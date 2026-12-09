package com.hisn.app.screenguard

import android.accessibilityservice.AccessibilityService
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import android.view.Display
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.Button
import androidx.annotation.RequiresApi
import com.hisn.app.R
import java.util.concurrent.Executor

/**
 * Screen Guard. Two layers, only while a watched app is in the foreground:
 *  1) Text: reads the labels apps put on sensitive posts (NSFW, "Sensitive content", 18+…).
 *  2) Image (Android 11+): takes a screenshot when the screen settles, runs the TFLite model
 *     on-device, and discards the bitmap immediately. Nothing is saved or uploaded.
 * On a hit: black overlay + Back, and a "block" event (package + time + layer only) to Flutter.
 * Adaptive (Update 22, AdaptiveScan): same screen → no model run; full screen first, bands only when
 * unsure; the video timer backs off on a still screen and slows down when the phone is hot.
 *
 * NOTE: the final app should have ONE AccessibilityService (strong mode settings guard + Screen Guard).
 * Merge this class with the strong-mode service when both exist.
 */
class ScreenGuardService : AccessibilityService() {

    private val tag = "HisnScreenGuard"
    private lateinit var worker: Handler
    private val main = Handler(Looper.getMainLooper())
    private var classifier: NsfwClassifier? = null

    private var watched: Set<String> = emptySet()
    private var threshold = 0.6f
    private var imageLayer = true

    private var currentPackage: String? = null
    private var lastShotAt = 0L
    private var overlay: View? = null
    private var blockedUntil = 0L

    private val scanRunnable = Runnable { scanNow() }
    private var pendingSince = 0L          // first event not scanned yet (for the max wait)
    private val adaptive = AdaptiveScan()
    private var secureFailures = 0         // FLAG_SECURE / failed shots in the current app

    // Videos change the screen without accessibility events, so while a watched app is in front
    // we also scan on a timer. Stops as soon as another app is in front.
    private val periodic = object : Runnable {
        override fun run() {
            val pkg = currentPackage
            if (pkg != null && pkg in watched && imageLayer) {
                // screen off = no scan (and no battery use); keep the timer for when it comes back
                val pm = getSystemService(POWER_SERVICE) as PowerManager
                if (pm.isInteractive) worker.post(scanRunnable)
                main.postDelayed(this, adaptive.periodicDelay(thermal(pm), pm.isPowerSaveMode))
            }
        }
    }

    companion object {
        private const val SETTLE_MS = 400L        // short pause after scrolling…
        private const val MAX_WAIT_MS = 900L      // …but never wait longer than this while scrolling goes on
        private const val MIN_INTERVAL_MS = 900L  // at most about one screenshot a second
        private const val PERIODIC_MS = 1500L     // first timer scan for videos (AdaptiveScan backs off from here)
        private const val OVERLAY_MS = 4000L
        private const val MAX_NODES = 400
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        val t = HandlerThread("hisn-guard").apply { start() }
        worker = Handler(t.looper)
        reloadConfig()
        worker.post {
            classifier = try { NsfwClassifier(this) } catch (e: Exception) {
                Log.e(tag, "model load failed, image layer off", e); null
            }
            // Tell the app, so it can show «حماية الصور متوقفة» instead of looking fully protected.
            ScreenGuardBridge.setStatus(if (classifier == null) "image_off" else "on", if (classifier == null) "model_missing" else null)
        }
        ScreenGuardBridge.service = this
    }

    fun reloadConfig() {
        watched = ScreenGuardConfig.watched(this)
        threshold = ScreenGuardConfig.threshold(this)
        imageLayer = ScreenGuardConfig.imageLayer(this)
        adaptive.safeFloor = ScreenGuardConfig.safeFloor(this)
    }

    private fun thermal(pm: PowerManager): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) pm.currentThermalStatus else AdaptiveScan.THERMAL_NONE

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        val pkg = event.packageName?.toString() ?: return
        if (pkg == packageName) return
        if (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED && pkg != currentPackage) {
            currentPackage = pkg
            secureFailures = 0
            adaptive.forget()
            main.removeCallbacks(periodic)
            if (pkg in watched && imageLayer && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) main.postDelayed(periodic, PERIODIC_MS)
        }
        if (pkg != currentPackage || pkg !in watched) return
        if (SystemClock.uptimeMillis() < blockedUntil) return

        // Layer 1 — text, cheap, runs on every relevant event.
        if (textSignal(rootInActiveWindow)) {
            block(pkg, "text", 1f)
            return
        }
        // Layer 2 — image: a short settle, but capped, so non-stop scrolling still gets scanned.
        if (imageLayer && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val now = SystemClock.uptimeMillis()
            adaptive.reset() // the user is doing something: back to the fast timer
            if (pendingSince == 0L) pendingSince = now
            val left = MAX_WAIT_MS - (now - pendingSince)
            worker.removeCallbacks(scanRunnable)
            worker.postDelayed(scanRunnable, minOf(SETTLE_MS, maxOf(0L, left)))
        }
    }

    private fun textSignal(root: AccessibilityNodeInfo?): Boolean {
        if (root == null) return false
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var seen = 0
        while (queue.isNotEmpty() && seen < MAX_NODES) {
            val n = queue.removeFirst()
            seen++
            val text = listOfNotNull(n.text, n.contentDescription).joinToString(" ").lowercase()
            if (text.isNotEmpty() && ScreenGuardConfig.TEXT_SIGNALS.any { text.contains(it) }) return true
            for (i in 0 until n.childCount) n.getChild(i)?.let { queue.add(it) }
        }
        return false
    }

    private fun scanNow() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        val now = SystemClock.uptimeMillis()
        if (now - lastShotAt < MIN_INTERVAL_MS) {
            worker.postDelayed(scanRunnable, MIN_INTERVAL_MS - (now - lastShotAt))
            return
        }
        val pkg = currentPackage ?: return
        if (classifier == null || pkg !in watched) return
        pendingSince = 0L
        lastShotAt = now
        takeShot(pkg)
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private fun takeShot(pkg: String) {
        val executor = Executor { worker.post(it) }
        takeScreenshot(Display.DEFAULT_DISPLAY, executor, object : TakeScreenshotCallback {
            override fun onSuccess(result: ScreenshotResult) {
                val hw = result.hardwareBuffer
                var soft: Bitmap? = null
                try {
                    val wrapped = Bitmap.wrapHardwareBuffer(hw, result.colorSpace) ?: return
                    // Downscale first: the model only needs ~224 px tiles.
                    val scale = 480f / wrapped.width
                    val copy = wrapped.copy(Bitmap.Config.ARGB_8888, false)
                    wrapped.recycle()
                    soft = Bitmap.createScaledBitmap(copy, 480, (copy.height * scale).toInt(), true)
                    if (soft !== copy) copy.recycle()
                    // same screen as last time (and it was safe) -> skip the model
                    val thumb = Bitmap.createScaledBitmap(soft, 9, 8, true)
                    val px = IntArray(72)
                    thumb.getPixels(px, 0, 9, 0, 0, 9, 8)
                    if (thumb !== soft) thumb.recycle()
                    val hash = AdaptiveScan.dHash(px)
                    if (!adaptive.shouldClassify(hash)) return
                    val heat = thermal(getSystemService(POWER_SERVICE) as PowerManager)
                    val s = classifier?.scoreScreen(soft, threshold) { adaptive.needBands(it, threshold, heat) } ?: 0f
                    adaptive.onResult(hash, s, threshold)
                    if (s >= threshold && pkg == currentPackage) main.post { block(pkg, "image", s) }
                } catch (e: Exception) {
                    Log.w(tag, "classify failed", e)
                } finally {
                    soft?.recycle()
                    hw.close()
                }
            }

            override fun onFailure(errorCode: Int) {
                // Secure windows (FLAG_SECURE: many video apps) return no image. After a few in a row,
                // tell the app that image protection is limited in this app (text layer + DNS still work).
                if (errorCode == AccessibilityService.ERROR_TAKE_SCREENSHOT_SECURE_WINDOW && ++secureFailures == 3) {
                    ScreenGuardBridge.setStatus("limited", "secure_window:" + pkg)
                }
            }
        })
    }

    private fun block(pkg: String, layer: String, score: Float) {
        adaptive.forget()
        blockedUntil = SystemClock.uptimeMillis() + OVERLAY_MS
        performGlobalAction(GLOBAL_ACTION_BACK)
        showOverlay()
        ScreenGuardBridge.emitBlock(pkg, layer, score)
    }

    private fun showOverlay() {
        if (overlay != null) return
        val wm = getSystemService(WINDOW_SERVICE) as WindowManager
        val view = LayoutInflater.from(this).inflate(R.layout.screen_guard_overlay, null)
        view.findViewById<Button>(R.id.guard_back).setOnClickListener { hideOverlay() }
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, // no SYSTEM_ALERT_WINDOW needed
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.OPAQUE
        ).apply { gravity = Gravity.CENTER }
        wm.addView(view, lp)
        overlay = view
        main.postDelayed({ hideOverlay() }, OVERLAY_MS)
    }

    private fun hideOverlay() {
        val v = overlay ?: return
        (getSystemService(WINDOW_SERVICE) as WindowManager).removeView(v)
        overlay = null
    }

    override fun onInterrupt() {}

    override fun onDestroy() {
        ScreenGuardBridge.service = null
        ScreenGuardBridge.setStatus("off", "service_stopped")
        main.removeCallbacks(periodic)
        hideOverlay()
        worker.removeCallbacksAndMessages(null)
        worker.post { classifier?.close(); classifier = null }
        worker.looper.quitSafely()
        super.onDestroy()
    }
}

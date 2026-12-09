package com.hisn.app.screenguard

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel

/**
 * Flutter <-> Screen Guard. Call ScreenGuardBridge.register(engine, context)
 * from MainActivity.configureFlutterEngine().
 */
object ScreenGuardBridge {
    @Volatile var service: ScreenGuardService? = null
    private var sink: EventChannel.EventSink? = null
    // on | image_off (model missing) | limited (an app blocks screenshots) | off
    @Volatile private var status: String = "off"
    @Volatile private var statusReason: String? = null
    private val main = Handler(Looper.getMainLooper())

    fun register(engine: FlutterEngine, context: Context) {
        val app = context.applicationContext
        MethodChannel(engine.dartExecutor.binaryMessenger, "hisn/screen_guard").setMethodCallHandler { call, result ->
            when (call.method) {
                "isEnabled" -> result.success(isEnabled(app))
                "status" -> result.success(mapOf(
                    "status" to (if (!isEnabled(app)) "off" else if (service == null) "starting" else status),
                    "reason" to statusReason))
                "openSettings" -> {
                    app.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    result.success(null)
                }
                "configure" -> {
                    val watched = call.argument<List<String>>("watched") ?: emptyList()
                    val threshold = call.argument<Double>("threshold") ?: 0.6
                    val imageLayer = call.argument<Boolean>("imageLayer") ?: true
                    ScreenGuardConfig.save(app, watched, threshold, imageLayer)
                    service?.reloadConfig()
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        }
        EventChannel(engine.dartExecutor.binaryMessenger, "hisn/screen_guard/events").setStreamHandler(
            object : EventChannel.StreamHandler {
                override fun onListen(args: Any?, events: EventChannel.EventSink) { sink = events }
                override fun onCancel(args: Any?) { sink = null }
            }
        )
    }

    fun setStatus(s: String, reason: String?) {
        status = s
        statusReason = reason
        main.post { sink?.success(mapOf("type" to "status", "status" to s, "reason" to reason)) }
    }

    /** Only metadata leaves the service: package, layer, score, time. Never pixels or text. */
    fun emitBlock(pkg: String, layer: String, score: Float) {
        main.post {
            sink?.success(mapOf("type" to "block", "package" to pkg, "layer" to layer, "score" to score.toDouble(), "at" to System.currentTimeMillis()))
        }
        // TODO: also write to a local Room/SQLite log so blocks are counted while Flutter is not running.
    }

    fun isEnabled(context: Context): Boolean {
        val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        val me = ComponentName(context, ScreenGuardService::class.java).flattenToString()
        return enabled.split(':').any { it.equals(me, ignoreCase = true) }
    }
}

package com.hisn.app.screenguard

/**
 * Adaptive scanning for Screen Guard (Update 22). Pure Kotlin (no Android classes) so it is unit-tested
 * on the JVM: android/adaptive-test/. Called from the main thread (events) and the worker thread
 * (screenshots), so the state-changing methods are synchronized.
 *
 *  1) Same screen → no model run. A 64-bit difference hash (dHash) of a 9×8 grey thumbnail is compared
 *     with the last scanned screen; if it barely changed and that screen was safe, the model is skipped.
 *  2) Full screen first, the three bands only when unsure. A full-screen score under [safeFloor] is
 *     treated as safe; between [safeFloor] and the threshold the bands are checked (small images in a feed).
 *  3) Back off on a still screen. The video timer starts at [baseMs] and doubles (up to [maxMs]) each
 *     time the screen didn't change. Any scroll / new window / changed screen resets it.
 *  4) Heat and battery saver. MODERATE heat or battery saver → timer ×2; SEVERE or worse → ×3 and no bands
 *     (full screen only). Text layer and DNS are never slowed down.
 */
class AdaptiveScan(
    private val baseMs: Long = 1500L,
    private val maxMs: Long = 6000L,
    private val sameScreenBits: Int = 4,
    var safeFloor: Float = 0.12f
) {
    companion object {
        // Same values as android.os.PowerManager.THERMAL_STATUS_*
        const val THERMAL_NONE = 0
        const val THERMAL_LIGHT = 1
        const val THERMAL_MODERATE = 2
        const val THERMAL_SEVERE = 3

        /** dHash of a 9×8 thumbnail given as ARGB ints (row by row): bit = left pixel brighter than right. */
        fun dHash(argb9x8: IntArray): Long {
            require(argb9x8.size == 72) { "need 9x8 pixels" }
            var h = 0L
            var bit = 0
            for (y in 0 until 8) for (x in 0 until 8) {
                if (luma(argb9x8[y * 9 + x]) > luma(argb9x8[y * 9 + x + 1])) h = h or (1L shl bit)
                bit++
            }
            return h
        }

        fun luma(p: Int): Int = (((p shr 16) and 0xFF) * 299 + ((p shr 8) and 0xFF) * 587 + (p and 0xFF) * 114) / 1000

        fun distance(a: Long, b: Long): Int = java.lang.Long.bitCount(a xor b)
    }

    private var lastHash: Long? = null
    private var lastWasSafe = false
    private var stillCount = 0

    /** false = same screen as last time and it was safe: skip the model. */
    @Synchronized
    fun shouldClassify(hash: Long): Boolean {
        val prev = lastHash
        val same = prev != null && distance(prev, hash) <= sameScreenBits
        if (same) stillCount++ else stillCount = 0
        return !(same && lastWasSafe)
    }

    @Synchronized
    fun onResult(hash: Long, score: Float, threshold: Float) {
        lastHash = hash
        lastWasSafe = score < threshold
    }

    /** New window, scroll, a block, or leaving the app. */
    @Synchronized
    fun reset() {
        stillCount = 0
    }

    @Synchronized
    fun forget() {
        lastHash = null
        lastWasSafe = false
        stillCount = 0
    }

    fun needBands(fullScore: Float, threshold: Float, thermal: Int): Boolean =
        thermal < THERMAL_SEVERE && fullScore >= safeFloor && fullScore < threshold

    @Synchronized
    fun periodicDelay(thermal: Int, powerSave: Boolean): Long {
        var d = baseMs shl minOf(stillCount, 3) // 1.5 s, 3 s, 6 s…
        if (d > maxMs) d = maxMs
        val heat = when {
            thermal >= THERMAL_SEVERE -> 3
            thermal >= THERMAL_MODERATE || powerSave -> 2
            else -> 1
        }
        return d * heat
    }
}

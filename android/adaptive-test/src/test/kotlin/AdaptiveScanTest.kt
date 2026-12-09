import com.hisn.app.screenguard.AdaptiveScan
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class AdaptiveScanTest {
    private fun gradient(shift: Int = 0) = IntArray(72) { i ->
        val v = ((i % 9) * 25 + shift).coerceIn(0, 255)
        (0xFF shl 24) or (v shl 16) or (v shl 8) or v
    }
    private fun noise(seed: Int) = IntArray(72) { i ->
        val v = ((i * 7919 + seed * 104729) % 251)
        (0xFF shl 24) or (v shl 16) or (v shl 8) or v
    }

    @Test fun sameScreenSkipsTheModelOnlyIfItWasSafe() {
        val a = AdaptiveScan()
        val h = AdaptiveScan.dHash(gradient())
        assertTrue(a.shouldClassify(h), "first time")
        a.onResult(h, 0.05f, 0.6f)
        assertFalse(a.shouldClassify(AdaptiveScan.dHash(gradient(3))), "tiny change = same screen, was safe")
        val b = AdaptiveScan()
        b.onResult(h, 0.9f, 0.6f)
        assertTrue(b.shouldClassify(h), "a blocked screen is checked again")
    }

    @Test fun changedScreenIsClassified() {
        val a = AdaptiveScan()
        val h1 = AdaptiveScan.dHash(noise(1))
        a.onResult(h1, 0.01f, 0.6f)
        val h2 = AdaptiveScan.dHash(noise(2))
        assertTrue(AdaptiveScan.distance(h1, h2) > 4)
        assertTrue(a.shouldClassify(h2))
    }

    @Test fun bandsOnlyWhenUnsureAndNotHot() {
        val a = AdaptiveScan(safeFloor = 0.12f)
        assertFalse(a.needBands(0.05f, 0.6f, AdaptiveScan.THERMAL_NONE), "clearly safe")
        assertTrue(a.needBands(0.3f, 0.6f, AdaptiveScan.THERMAL_NONE), "unsure")
        assertFalse(a.needBands(0.3f, 0.6f, AdaptiveScan.THERMAL_SEVERE), "too hot: full screen only")
        assertFalse(a.needBands(0.7f, 0.6f, AdaptiveScan.THERMAL_NONE), "already over")
    }

    @Test fun timerBacksOffOnAStillScreenAndSlowsWhenHot() {
        val a = AdaptiveScan()
        val h = AdaptiveScan.dHash(gradient())
        assertEquals(1500L, a.periodicDelay(0, false))
        a.onResult(h, 0.01f, 0.6f)
        repeat(3) { a.shouldClassify(h) }
        assertEquals(6000L, a.periodicDelay(0, false), "still screen: 1.5 -> 6 s")
        a.reset()
        assertEquals(1500L, a.periodicDelay(0, false), "scroll resets")
        assertEquals(3000L, a.periodicDelay(AdaptiveScan.THERMAL_MODERATE, false))
        assertEquals(3000L, a.periodicDelay(0, true), "battery saver")
        assertEquals(4500L, a.periodicDelay(AdaptiveScan.THERMAL_SEVERE, false))
    }
}

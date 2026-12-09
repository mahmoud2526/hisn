package com.hisn.app.screenguard

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import org.tensorflow.lite.Interpreter
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.MappedByteBuffer
import java.nio.channels.FileChannel

/**
 * On-device image classifier (TFLite). Nothing leaves the phone.
 *
 * Expected model (see tools/convert_model.py): MobileNetV2 224x224 RGB float input scaled to 0..1,
 * 5 softmax outputs in alphabetical order: drawings, hentai, neutral, porn, sexy
 * (the open-source GantMan/nsfw_model layout). Change LABELS/INPUT if you use another model.
 */
class NsfwClassifier(context: Context, modelAsset: String = "nsfw_mobilenet_v2.tflite") : AutoCloseable {

    companion object {
        const val INPUT = 224
        val LABELS = listOf("drawings", "hentai", "neutral", "porn", "sexy")
        private const val IDX_HENTAI = 1
        private const val IDX_PORN = 3
        private const val IDX_SEXY = 4
    }

    private val interpreter: Interpreter
    private val input: ByteBuffer = ByteBuffer.allocateDirect(4 * INPUT * INPUT * 3).order(ByteOrder.nativeOrder())
    private val output = Array(1) { FloatArray(LABELS.size) }
    private val pixels = IntArray(INPUT * INPUT)
    private val tile: Bitmap = Bitmap.createBitmap(INPUT, INPUT, Bitmap.Config.ARGB_8888)
    private val tileCanvas = Canvas(tile)
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)

    init {
        val options = Interpreter.Options().apply {
            setNumThreads(2)
            setUseXNNPACK(true)
        }
        interpreter = Interpreter(loadModel(context, modelAsset), options)
    }

    private fun loadModel(context: Context, asset: String): MappedByteBuffer {
        context.assets.openFd(asset).use { fd ->
            FileInputStream(fd.fileDescriptor).use { stream ->
                return stream.channel.map(FileChannel.MapMode.READ_ONLY, fd.startOffset, fd.declaredLength)
            }
        }
    }

    /** Unsafe score 0..1 for one region of the screen. */
    @Synchronized
    fun score(src: Bitmap, region: Rect): Float {
        // Letterbox the region into a 224x224 tile (keeps aspect ratio, black bars).
        tileCanvas.drawColor(Color.BLACK)
        val scale = minOf(INPUT.toFloat() / region.width(), INPUT.toFloat() / region.height())
        val w = region.width() * scale
        val h = region.height() * scale
        val m = Matrix().apply {
            postTranslate(-region.left.toFloat(), -region.top.toFloat())
            postScale(scale, scale)
            postTranslate((INPUT - w) / 2f, (INPUT - h) / 2f)
        }
        tileCanvas.save()
        tileCanvas.clipRect((INPUT - w) / 2f, (INPUT - h) / 2f, (INPUT + w) / 2f, (INPUT + h) / 2f)
        tileCanvas.drawBitmap(src, m, paint)
        tileCanvas.restore()

        tile.getPixels(pixels, 0, INPUT, 0, 0, INPUT, INPUT)
        input.rewind()
        for (p in pixels) {
            input.putFloat(((p shr 16) and 0xFF) / 255f)
            input.putFloat(((p shr 8) and 0xFF) / 255f)
            input.putFloat((p and 0xFF) / 255f)
        }
        input.rewind()
        interpreter.run(input, output)
        val o = output[0]
        return (o[IDX_PORN] + o[IDX_HENTAI] + 0.6f * o[IDX_SEXY]).coerceIn(0f, 1f)
    }

    /**
     * Full screen first. Feeds show images in parts of the screen, so when [needBands] says the full-screen
     * score is "unsure" (AdaptiveScan.needBands), also check three overlapping square bands
     * (top / middle / bottom). Returns the max score; stops as soon as one tile is over the threshold.
     */
    fun scoreScreen(screen: Bitmap, threshold: Float, needBands: (Float) -> Boolean = { true }): Float {
        val W = screen.width
        val H = screen.height
        var best = score(screen, Rect(0, 0, W, H))
        if (best >= threshold || !needBands(best)) return best
        val band = minOf(W, H)
        if (H > band) {
            for (r in listOf(Rect(0, 0, W, band), Rect(0, (H - band) / 2, W, (H + band) / 2), Rect(0, H - band, W, H))) {
                best = maxOf(best, score(screen, r))
                if (best >= threshold) break
            }
        }
        return best
    }

    override fun close() {
        interpreter.close()
        tile.recycle()
    }
}

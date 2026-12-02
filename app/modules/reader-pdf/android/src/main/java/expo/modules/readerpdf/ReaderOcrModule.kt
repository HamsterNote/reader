package expo.modules.readerpdf

import android.graphics.BitmapFactory
import android.util.Base64
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val BYTE_LIMIT = 16 * 1024 * 1024
private const val PIXEL_LIMIT = 16_777_216
private val pngSignature = byteArrayOf(137.toByte(), 80, 78, 71, 13, 10, 26, 10)

private class InvalidImage : CodedException("OCR_INVALID_REQUEST", "OCR requires a valid PNG page image.", null)
private class ImageTooLarge : CodedException("OCR_INPUT_TOO_LARGE", "OCR page image exceeds the size limit.", null)

class ReaderOcrModule : Module() {
  private val recognitionQueue = Dispatchers.IO.limitedParallelism(1)

  override fun definition() = ModuleDefinition {
    Name("ReaderOcr")

    AsyncFunction("recognizePage") Coroutine { imageBase64: String ->
      withContext(recognitionQueue) { recognizePage(imageBase64) }
    }
  }

  private fun recognizePage(base64: String): List<Map<String, Any>> {
    if (base64.length > (BYTE_LIMIT + 2) / 3 * 4) throw ImageTooLarge()
    val bytes = try {
      Base64.decode(base64, Base64.NO_WRAP)
    } catch (_: IllegalArgumentException) {
      throw InvalidImage()
    }
    if (bytes.size > BYTE_LIMIT) throw ImageTooLarge()
    if (bytes.size < pngSignature.size || pngSignature.indices.any { bytes[it] != pngSignature[it] }) {
      throw InvalidImage()
    }
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw InvalidImage()
    if (bounds.outWidth > PIXEL_LIMIT / bounds.outHeight) throw ImageTooLarge()
    val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: throw InvalidImage()
    try {
      TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build()).use { recognizer ->
        val result = Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 0)))
        return result.textBlocks.flatMap { it.lines }.mapIndexedNotNull { index, line ->
          val box = line.boundingBox ?: return@mapIndexedNotNull null
          val left = box.left.toDouble() / bitmap.width
          val top = box.top.toDouble() / bitmap.height
          val right = box.right.toDouble() / bitmap.width
          val bottom = box.bottom.toDouble() / bitmap.height
          mapOf(
            "id" to "line-$index",
            "content" to line.text,
            "polygon" to listOf(listOf(left, top), listOf(right, top), listOf(right, bottom), listOf(left, bottom))
          )
        }
      }
    } finally {
      bitmap.recycle()
    }
  }
}

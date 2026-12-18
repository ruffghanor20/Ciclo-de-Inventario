package expo.modules.inventorylabel

import org.json.JSONObject
import kotlin.math.roundToInt

internal const val DOTS_PER_MM_203 = 8f

internal fun mmToDots203(mm: Float): Int {
  require(mm.isFinite() && mm > 0f) { "A medida deve ser maior que zero." }
  return (mm * DOTS_PER_MM_203).roundToInt()
}

internal data class LabelPrintConfig(
  val protocol: String,
  val widthMm: Float,
  val feedLengthMm: Float,
  val rotation: Int,
  val marginLeftMm: Float,
  val marginRightMm: Float,
  val marginTopMm: Float,
  val marginBottomMm: Float,
  val offsetXmm: Float,
  val offsetYmm: Float,
  val dpi: Int = 203,
) {
  init {
    require(protocol == "cpcl" || protocol == "zpl") { "Use CPCL ou ZPL no perfil Zebra ZQ630." }
    require(widthMm in 20f..104f) { "A largura da etiqueta deve ficar entre 20 e 104 mm." }
    require(feedLengthMm in 20f..300f) { "O comprimento no avanço deve ficar entre 20 e 300 mm." }
    require(rotation == 0 || rotation == 90) { "A rotação deve ser 0° ou 90°." }
    require(dpi == 203) { "O perfil Zebra ZQ630 requer 203 dpi." }
    require(listOf(marginLeftMm, marginRightMm, marginTopMm, marginBottomMm).all { it in 0f..20f }) {
      "As margens devem ficar entre 0 e 20 mm."
    }
    require(marginLeftMm + marginRightMm < widthMm - 10f) { "As margens laterais deixam pouca área útil." }
    require(marginTopMm + marginBottomMm < feedLengthMm - 10f) { "As margens verticais deixam pouca área útil." }
    require(offsetXmm in -10f..10f && offsetYmm in -10f..10f) { "O ajuste fino deve ficar entre -10 e 10 mm." }
  }

  companion object {
    fun fromJson(raw: String): LabelPrintConfig {
      val json = JSONObject(raw)
      return LabelPrintConfig(
        protocol = json.optString("protocol", "cpcl").trim().lowercase(),
        widthMm = json.optDouble("widthMm", 60.0).toFloat(),
        feedLengthMm = json.optDouble("feedLengthMm", 90.0).toFloat(),
        rotation = json.optInt("rotation", 90),
        marginLeftMm = json.optDouble("marginLeftMm", 3.0).toFloat(),
        marginRightMm = json.optDouble("marginRightMm", 3.0).toFloat(),
        marginTopMm = json.optDouble("marginTopMm", 3.0).toFloat(),
        marginBottomMm = json.optDouble("marginBottomMm", 3.0).toFloat(),
        offsetXmm = json.optDouble("offsetXmm", 0.0).toFloat(),
        offsetYmm = json.optDouble("offsetYmm", 0.0).toFloat(),
        dpi = json.optInt("dpi", 203),
      )
    }
  }
}

internal data class LabelPlacement(
  val outputWidthDots: Int,
  val outputHeightDots: Int,
  val x: Float,
  val y: Float,
  val scale: Float,
  val drawnWidth: Float,
  val drawnHeight: Float,
  val rotation: Int,
)

internal fun placementFor(config: LabelPrintConfig): LabelPlacement {
  val outputWidth = mmToDots203(config.widthMm)
  val outputHeight = mmToDots203(config.feedLengthMm)
  val left = config.marginLeftMm * DOTS_PER_MM_203
  val right = config.marginRightMm * DOTS_PER_MM_203
  val top = config.marginTopMm * DOTS_PER_MM_203
  val bottom = config.marginBottomMm * DOTS_PER_MM_203
  val availableWidth = outputWidth - left - right
  val availableHeight = outputHeight - top - bottom
  val sourceWidth = if (config.rotation == 90) 480f else 720f
  val sourceHeight = if (config.rotation == 90) 720f else 480f
  val scale = minOf(availableWidth / sourceWidth, availableHeight / sourceHeight)
  require(scale > 0f) { "A etiqueta não possui área útil para impressão." }
  val drawnWidth = sourceWidth * scale
  val drawnHeight = sourceHeight * scale
  return LabelPlacement(
    outputWidthDots = outputWidth,
    outputHeightDots = outputHeight,
    x = left + (availableWidth - drawnWidth) / 2f + config.offsetXmm * DOTS_PER_MM_203,
    y = top + (availableHeight - drawnHeight) / 2f + config.offsetYmm * DOTS_PER_MM_203,
    scale = scale,
    drawnWidth = drawnWidth,
    drawnHeight = drawnHeight,
    rotation = config.rotation,
  )
}

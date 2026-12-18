package expo.modules.inventorylabel

import com.google.zxing.BinaryBitmap
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], manifest = Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CountLabelTest {
  private val payload = """{"codigo":"000123","descricao":"Conexão Ø 25 mm ^ ~ &","quantidade":11.125,"endereco":"R.13.11.D","uc":"00000001234567890123"}"""

  private fun decodeMono(width: Int, height: Int, bytes: ByteArray, blackBit: Int): String {
    assertEquals(width * height / 8, bytes.size)
    val pixels = IntArray(width * height) { i ->
      val bit = (bytes[i / 8].toInt() ushr (7 - (i % 8))) and 1
      if (bit == blackBit) 0xff000000.toInt() else -1
    }
    val binary = BinaryBitmap(HybridBinarizer(RGBLuminanceSource(width, height, pixels)))
    return QRCodeReader().decode(binary).text
  }

  private fun hexToBytes(hex: String): ByteArray =
    ByteArray(hex.length / 2) { i -> hex.substring(i * 2, i * 2 + 2).toInt(16).toByte() }

  @Test
  fun qrDecodesFromFinalZebraRaster() {
    val zpl = BluetoothPrinter.rasterZpl(CountLabel(payload, "11,125"))
    val header = "^GFA,43200,43200,60,"
    assertTrue(zpl.contains("^PW480^LL720"))
    val data = zpl.substringAfter(header).substringBefore("^FS")
    assertEquals(480 * 720 / 4, data.length)
    assertEquals(payload, decodeMono(480, 720, hexToBytes(data), blackBit = 1))
  }

  @Test
  fun qrDecodesFromTsplCpclEscPosAndEpl() {
    val label = CountLabel(payload, "11,125")

    // TSPL (60 mm, 0 = preto)
    val tspl = BluetoothPrinter.encode(label, "tspl", 60)
    val tsplHeader = "SIZE 60 mm,90 mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 1\r\nCLS\r\nBITMAP 0,0,60,720,0,".toByteArray(Charsets.US_ASCII)
    val tsplFooter = "\r\nPRINT 1,1\r\n".toByteArray(Charsets.US_ASCII)
    assertTrue(tspl.copyOfRange(0, tsplHeader.size).contentEquals(tsplHeader))
    assertTrue(tspl.copyOfRange(tspl.size - tsplFooter.size, tspl.size).contentEquals(tsplFooter))
    assertEquals(payload, decodeMono(480, 720, tspl.copyOfRange(tsplHeader.size, tspl.size - tsplFooter.size), blackBit = 0))

    // CPCL (60 mm, 1 = preto)
    val cpcl = BluetoothPrinter.encode(label, "cpcl", 60).toString(Charsets.US_ASCII)
    assertTrue(cpcl.startsWith("! 0 200 200 720 1\r\nPW 480\r\nEG 60 720 0 0 "))
    val cpclHex = cpcl.substringAfter("EG 60 720 0 0 ").substringBefore("\r\nFORM")
    assertEquals(payload, decodeMono(480, 720, hexToBytes(cpclHex), blackBit = 1))

    // ESC/POS (58 mm -> 384x576 e 80 mm -> 576x384, 1 = preto)
    val esc58 = BluetoothPrinter.encode(label, "escpos", 58)
    val escPrefixLen = 2 + 3 + 8
    assertEquals(0x1D.toByte(), esc58[5])
    assertEquals(0x76.toByte(), esc58[6])
    assertEquals(payload, decodeMono(384, 576, esc58.copyOfRange(escPrefixLen, escPrefixLen + 48 * 576), blackBit = 1))

    val esc80 = BluetoothPrinter.encode(label, "escpos", 80)
    assertEquals(payload, decodeMono(576, 384, esc80.copyOfRange(escPrefixLen, escPrefixLen + 72 * 384), blackBit = 1))

    // EPL / PPLB (100 mm -> 800x480, 0 = preto)
    val epl = BluetoothPrinter.encode(label, "epl", 100)
    val eplHeader = "\nN\nq800\nQ480,24\nGW0,0,100,480,".toByteArray(Charsets.US_ASCII)
    val eplFooter = "\nP1\n".toByteArray(Charsets.US_ASCII)
    assertTrue(epl.copyOfRange(0, eplHeader.size).contentEquals(eplHeader))
    assertTrue(epl.copyOfRange(epl.size - eplFooter.size, epl.size).contentEquals(eplFooter))
    assertEquals(payload, decodeMono(800, 480, epl.copyOfRange(eplHeader.size, epl.size - eplFooter.size), blackBit = 0))
  }

  @Test
  fun millimetersAndRotationKeepOutputWidthSeparateFromFeedLength() {
    assertEquals(480, mmToDots203(60f))
    assertEquals(720, mmToDots203(90f))
    val portrait = LabelPrintConfig("cpcl", 60f, 90f, 90, 3f, 3f, 3f, 3f, 0f, 0f)
    val landscape = LabelPrintConfig("zpl", 90f, 60f, 0, 3f, 3f, 3f, 3f, 0f, 0f)
    val portraitPlacement = placementFor(portrait)
    val landscapePlacement = placementFor(landscape)
    assertEquals(480, portraitPlacement.outputWidthDots)
    assertEquals(720, portraitPlacement.outputHeightDots)
    assertEquals(90, portraitPlacement.rotation)
    assertEquals(720, landscapePlacement.outputWidthDots)
    assertEquals(480, landscapePlacement.outputHeightDots)
    assertEquals(0, landscapePlacement.rotation)
  }

  @Test
  fun configuredCpclAndZplPrintOneReadableLabelInBothOrientations() {
    val label = CountLabel(payload, "11,125")
    val cpclConfig = LabelPrintConfig("cpcl", 60f, 90f, 90, 3f, 3f, 3f, 3f, 0f, 0f)
    val zplConfig = LabelPrintConfig("zpl", 90f, 60f, 0, 3f, 3f, 3f, 3f, 0f, 0f)

    val cpclRaster = BluetoothPrinter.rasterize(label, cpclConfig)
    val zplRaster = BluetoothPrinter.rasterize(label, zplConfig)
    assertEquals(payload, decodeMono(cpclRaster.width, cpclRaster.height, cpclRaster.monoBlack1, blackBit = 1))
    assertEquals(payload, decodeMono(zplRaster.width, zplRaster.height, zplRaster.monoBlack1, blackBit = 1))

    val cpcl = BluetoothPrinter.encodeConfigured(label, cpclConfig).toString(Charsets.US_ASCII)
    assertTrue(cpcl.startsWith("! 0 200 200 720 1\r\nPW 480\r\nEG 60 720 0 0 "))
    assertEquals(1, Regex("PRINT\\r\\n").findAll(cpcl).count())

    val zpl = BluetoothPrinter.encodeConfigured(label, zplConfig).toString(Charsets.US_ASCII)
    assertTrue(zpl.contains("^PW720^LL480"))
    assertTrue(zpl.endsWith("^FS^PQ1,0,1,N^XZ"))
    assertEquals(1, Regex("\\^PQ1").findAll(zpl).count())
  }

  @Test
  fun linkOsDiagnosticDistinguishesReadyMediaHeadAndPause() {
    val ready = BluetoothPrinter.parseSystemStatus("\"0\",\"0\",\"00000000\",\"00000000\",\"0\",\"00000000\",\"00000000\"")
    assertEquals(true, ready["responseReceived"])
    assertEquals(true, ready["ready"])
    assertFalse(ready["mediaOut"] as Boolean)

    val blocked = BluetoothPrinter.parseSystemStatus("\"1\",\"1\",\"00000000\",\"00000005\",\"0\",\"00000000\",\"00000000\"")
    assertEquals(false, blocked["ready"])
    assertEquals(true, blocked["paused"])
    assertEquals(true, blocked["mediaOut"])
    assertEquals(true, blocked["headOpen"])

    val absent = BluetoothPrinter.parseSystemStatus("")
    assertEquals(false, absent["responseReceived"])
    assertEquals(null, absent["ready"])
  }
}

package expo.modules.inventorylabel

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

internal data class RasterImage(
  val width: Int,
  val height: Int,
  val widthMm: Float,
  val heightMm: Float,
  val monoBlack1: ByteArray,
) {
  val bytesPerRow: Int get() = (width + 7) / 8
}

private class TransmissionIOException(cause: IOException, val mayHaveStarted: Boolean) : IOException(cause)

@SuppressLint("MissingPermission") // BLUETOOTH_CONNECT é solicitado pela tela antes de acessar aparelhos pareados.
internal object BluetoothPrinter {
  private val serial = UUID.fromString("00001101-0000-1000-8000-00805f9b34fb")
  private val hex = "0123456789ABCDEF"

  private fun adapter(context: Context) =
    (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
      ?.takeIf { it.isEnabled } ?: error("Ative o Bluetooth do coletor.")

  fun paired(context: Context): List<Map<String, String>> =
    adapter(context).bondedDevices.map { mapOf("name" to (it.name ?: it.address), "address" to it.address) }
      .sortedBy { it["name"] }

  private fun pairedDevice(context: Context, address: String): BluetoothDevice =
    adapter(context).bondedDevices.firstOrNull { it.address == address }
      ?: error("Impressora não encontrada entre os dispositivos pareados.")

  fun send(context: Context, address: String, label: CountLabel, protocol: String = "zpl", widthMm: Int = 60) {
    sendSafely(pairedDevice(context, address), encode(label, protocol, widthMm))
  }

  fun sendConfigured(context: Context, address: String, label: CountLabel, config: LabelPrintConfig): Map<String, Any> {
    val data = encodeConfigured(label, config)
    sendSafely(pairedDevice(context, address), data)
    return mapOf(
      "transport" to "bluetooth",
      "transmission" to "sent",
      "confirmation" to "not-confirmed",
      "bytes" to data.size,
      "protocol" to config.protocol,
    )
  }

  private fun sendSafely(device: BluetoothDevice, data: ByteArray) {
    try {
      sendRfcomm(device, data, insecure = false)
    } catch (first: TransmissionIOException) {
      if (first.mayHaveStarted) {
        throw IOException("A conexão falhou após o possível início da transmissão. A etiqueta não foi reenviada para evitar duplicidade.", first)
      }
      try {
        sendRfcomm(device, data, insecure = true)
      } catch (second: TransmissionIOException) {
        if (second.mayHaveStarted) {
          throw IOException("A conexão falhou após o possível início da transmissão. A etiqueta não foi reenviada para evitar duplicidade.", second)
        }
        throw IOException("Não foi possível abrir a conexão Bluetooth clássica com a impressora.", second)
      }
    }
  }

  private fun openSocket(device: BluetoothDevice, insecure: Boolean): BluetoothSocket =
    if (insecure) device.createInsecureRfcommSocketToServiceRecord(serial)
    else device.createRfcommSocketToServiceRecord(serial)

  private fun sendRfcomm(device: BluetoothDevice, data: ByteArray, insecure: Boolean) {
    val timer = Executors.newSingleThreadScheduledExecutor()
    var mayHaveStarted = false
    try {
      val socket = openSocket(device, insecure)
      socket.use { s ->
        val deadline = timer.schedule({ try { s.close() } catch (_: IOException) { } }, 20, TimeUnit.SECONDS)
        try {
          s.connect()
          mayHaveStarted = true
          s.outputStream.write(data)
          s.outputStream.flush()
          Thread.sleep(250)
        } catch (e: IOException) {
          throw TransmissionIOException(e, mayHaveStarted)
        } finally { deadline.cancel(false) }
      }
    } finally { timer.shutdownNow() }
  }

  fun diagnose(context: Context, address: String): Map<String, Any?> {
    val device = pairedDevice(context, address)
    return try {
      diagnoseRfcomm(device, insecure = false)
    } catch (_: IOException) {
      diagnoseRfcomm(device, insecure = true)
    }
  }

  private fun diagnoseRfcomm(device: BluetoothDevice, insecure: Boolean): Map<String, Any?> {
    openSocket(device, insecure).use { socket ->
      socket.connect()
      socket.outputStream.apply {
        // SGD funciona separadamente da linguagem de impressão em impressoras Link-OS.
        write("! U1 getvar \"zpl.system_status\"\r\n".toByteArray(Charsets.US_ASCII))
        flush()
      }
      val out = ByteArrayOutputStream()
      val buffer = ByteArray(512)
      val deadline = System.currentTimeMillis() + 3_500L
      var lastData = 0L
      while (System.currentTimeMillis() < deadline) {
        val available = socket.inputStream.available()
        if (available > 0) {
          val count = socket.inputStream.read(buffer, 0, minOf(buffer.size, available))
          if (count > 0) {
            out.write(buffer, 0, count)
            lastData = System.currentTimeMillis()
          }
        } else if (lastData > 0L && System.currentTimeMillis() - lastData > 250L) break
        Thread.sleep(40)
      }
      return parseSystemStatus(out.toString(Charsets.US_ASCII.name()))
    }
  }

  internal fun parseSystemStatus(response: String): Map<String, Any?> {
    if (response.isBlank()) return mapOf(
      "responseReceived" to false,
      "ready" to null,
      "mediaOut" to null,
      "headOpen" to null,
      "paused" to null,
      "message" to "Sem resposta ao diagnóstico. Verifique se a impressora está ligada, pareada e ao alcance; nenhuma configuração foi alterada.",
    )
    val values = Regex("\"([^\"]*)\"").findAll(response).map { it.groupValues[1] }.toList()
    if (values.size < 7) return mapOf(
      "responseReceived" to true,
      "ready" to null,
      "mediaOut" to null,
      "headOpen" to null,
      "paused" to null,
      "message" to "A impressora respondeu, mas o estado retornado não pôde ser interpretado.",
    )
    val paused = values[0] == "1"
    val errorFlag = values[1] == "1"
    val errorGroup1 = values[3].toLongOrNull(16) ?: 0L
    val mediaOut = errorFlag && (errorGroup1 and 0x1L) != 0L
    val headOpen = errorFlag && (errorGroup1 and 0x4L) != 0L
    val issues = buildList {
      if (mediaOut) add("sem papel/etiqueta")
      if (headOpen) add("tampa/cabeça aberta")
      if (paused) add("pausada")
      if (errorFlag && !mediaOut && !headOpen) add("erro informado pela impressora")
    }
    val ready = !paused && !errorFlag
    return mapOf(
      "responseReceived" to true,
      "ready" to ready,
      "mediaOut" to mediaOut,
      "headOpen" to headOpen,
      "paused" to paused,
      "message" to if (issues.isEmpty()) "A Zebra respondeu e não informou papel ausente, tampa aberta ou pausa. Isso não confirma a impressão da última etiqueta."
        else "Diagnóstico da Zebra: ${issues.joinToString(", ")}.",
    )
  }

  fun sendNetwork(host: String, port: Int, label: CountLabel, protocol: String = "zpl", widthMm: Int = 60) {
    val cleanHost = host.trim()
    require(cleanHost.isNotEmpty()) { "Informe o IP ou endereço de rede da impressora." }
    require(port in 1..65535) { "Informe uma porta de rede válida (ex.: 9100)." }
    val data = encode(label, protocol, widthMm)
    Socket().use { socket ->
      socket.soTimeout = 15_000
      socket.connect(InetSocketAddress(cleanHost, port), 10_000)
      socket.getOutputStream().apply { write(data); flush() }
      Thread.sleep(150)
    }
  }

  internal fun rasterZpl(label: CountLabel, widthMm: Int = 60): String =
    encode(label, "zpl", widthMm).toString(Charsets.US_ASCII)

  internal fun encode(label: CountLabel, protocol: String = "zpl", widthMm: Int = 60): ByteArray {
    val raster = rasterize(label, widthMm)
    return encodeRaster(raster, protocol)
  }

  internal fun encodeConfigured(label: CountLabel, config: LabelPrintConfig): ByteArray =
    encodeRaster(rasterize(label, config), config.protocol)

  private fun encodeRaster(raster: RasterImage, protocol: String): ByteArray = when (protocol.trim().lowercase()) {
    "zpl", "" -> encodeZpl(raster)
    "tspl" -> encodeTspl(raster)
    "cpcl" -> encodeCpcl(raster)
    "escpos" -> encodeEscPos(raster)
    "epl" -> encodeEpl(raster)
    else -> error("Linguagem de impressão não suportada: $protocol.")
  }

  // Caminho legado: mantém exatamente as dimensões e escalas usadas nas versões anteriores.
  internal fun rasterize(label: CountLabel, widthMm: Int = 60): RasterImage {
    val (width, height, physW, physH, rotated) = when (widthMm) {
      58 -> intArrayOf(384, 576, 58, 72, 1)
      80 -> intArrayOf(576, 384, 80, 48, 0)
      100 -> intArrayOf(800, 480, 100, 60, 0)
      else -> intArrayOf(480, 720, 60, 90, 1)
    }
    return drawRaster(width, height, physW.toFloat(), physH.toFloat()) { canvas ->
      if (rotated == 1) {
        val scale = width / 480f
        canvas.translate(width.toFloat(), 0f)
        canvas.rotate(90f)
        if (scale != 1f) canvas.scale(scale, scale)
      } else {
        val scale = minOf(1f, width / 720f)
        val offsetX = (width - 720f * scale) / 2f
        if (offsetX > 0f) canvas.translate(offsetX, 0f)
        if (scale != 1f) canvas.scale(scale, scale)
      }
      label.draw(canvas)
    }
  }

  internal fun rasterize(label: CountLabel, config: LabelPrintConfig): RasterImage {
    val place = placementFor(config)
    return drawRaster(place.outputWidthDots, place.outputHeightDots, config.widthMm, config.feedLengthMm) { canvas ->
      if (place.rotation == 90) {
        canvas.translate(place.x + place.drawnWidth, place.y)
        canvas.rotate(90f)
        canvas.scale(place.scale, place.scale)
      } else {
        canvas.translate(place.x, place.y)
        canvas.scale(place.scale, place.scale)
      }
      label.draw(canvas)
    }
  }

  private fun drawRaster(
    width: Int,
    height: Int,
    widthMm: Float,
    heightMm: Float,
    draw: (Canvas) -> Unit,
  ): RasterImage {
    val image = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    try {
      val canvas = Canvas(image)
      canvas.drawColor(Color.WHITE)
      canvas.save()
      canvas.clipRect(0, 0, width, height)
      draw(canvas)
      canvas.restore()
      val bytesPerRow = (width + 7) / 8
      val out = ByteArray(bytesPerRow * height)
      val row = IntArray(width)
      var pos = 0
      for (y in 0 until height) {
        image.getPixels(row, 0, width, 0, y, width, 1)
        for (start in 0 until width step 8) {
          var value = 0
          for (i in 0..7) {
            val black = start + i < width && Color.red(row[start + i]) < 128
            value = (value shl 1) or if (black) 1 else 0
          }
          out[pos++] = value.toByte()
        }
      }
      return RasterImage(width, height, widthMm, heightMm, out)
    } finally { image.recycle() }
  }

  private fun toHex(bytes: ByteArray): String = buildString(bytes.size * 2) {
    for (b in bytes) {
      val v = b.toInt() and 0xFF
      append(hex[v ushr 4]); append(hex[v and 15])
    }
  }

  private fun invertBits(bytes: ByteArray): ByteArray =
    ByteArray(bytes.size) { i -> (bytes[i].toInt().inv() and 0xFF).toByte() }

  private fun formatMm(value: Float): String =
    if (value % 1f == 0f) value.toInt().toString() else value.toString().trimEnd('0').trimEnd('.')

  private fun encodeZpl(r: RasterImage): ByteArray {
    val zpl = buildString(r.monoBlack1.size * 2 + 112) {
      append("^XA^LH0,0^FWN^PON^PW${r.width}^LL${r.height}^FO0,0^GFA,${r.monoBlack1.size},${r.monoBlack1.size},${r.bytesPerRow},")
      append(toHex(r.monoBlack1))
      append("^FS^PQ1,0,1,N^XZ")
    }
    return zpl.toByteArray(Charsets.US_ASCII)
  }

  private fun encodeTspl(r: RasterImage): ByteArray {
    val out = ByteArrayOutputStream(r.monoBlack1.size + 128)
    val header = "SIZE ${formatMm(r.widthMm)} mm,${formatMm(r.heightMm)} mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 1\r\nCLS\r\nBITMAP 0,0,${r.bytesPerRow},${r.height},0,"
    out.write(header.toByteArray(Charsets.US_ASCII)); out.write(invertBits(r.monoBlack1))
    out.write("\r\nPRINT 1,1\r\n".toByteArray(Charsets.US_ASCII))
    return out.toByteArray()
  }

  private fun encodeCpcl(r: RasterImage): ByteArray {
    val cpcl = buildString(r.monoBlack1.size * 2 + 112) {
      append("! 0 200 200 ${r.height} 1\r\n")
      append("PW ${r.width}\r\n")
      append("EG ${r.bytesPerRow} ${r.height} 0 0 ")
      append(toHex(r.monoBlack1))
      append("\r\nFORM\r\nPRINT\r\n")
    }
    return cpcl.toByteArray(Charsets.US_ASCII)
  }

  private fun encodeEscPos(r: RasterImage): ByteArray {
    val out = ByteArrayOutputStream(r.monoBlack1.size + 32)
    out.write(byteArrayOf(0x1B, 0x40)); out.write(byteArrayOf(0x1B, 0x61, 0x01))
    val xL = (r.bytesPerRow and 0xFF).toByte(); val xH = ((r.bytesPerRow ushr 8) and 0xFF).toByte()
    val yL = (r.height and 0xFF).toByte(); val yH = ((r.height ushr 8) and 0xFF).toByte()
    out.write(byteArrayOf(0x1D, 0x76, 0x30, 0x00, xL, xH, yL, yH))
    out.write(r.monoBlack1); out.write(byteArrayOf(0x1B, 0x64, 0x04)); out.write(byteArrayOf(0x1D, 0x56, 0x42, 0x00))
    return out.toByteArray()
  }

  private fun encodeEpl(r: RasterImage): ByteArray {
    val out = ByteArrayOutputStream(r.monoBlack1.size + 96)
    val header = "\nN\nq${r.width}\nQ${r.height},24\nGW0,0,${r.bytesPerRow},${r.height},"
    out.write(header.toByteArray(Charsets.US_ASCII)); out.write(invertBits(r.monoBlack1)); out.write("\nP1\n".toByteArray(Charsets.US_ASCII))
    return out.toByteArray()
  }
}

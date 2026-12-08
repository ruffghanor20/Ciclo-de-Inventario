package expo.modules.inventorylabel

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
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
  val widthMm: Int,
  val heightMm: Int,
  val monoBlack1: ByteArray,
) {
  val bytesPerRow: Int get() = width / 8
}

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

  fun send(context: Context, address: String, label: CountLabel, protocol: String = "zpl", widthMm: Int = 60) {
    val device = adapter(context).bondedDevices.firstOrNull { it.address == address }
      ?: error("Impressora não encontrada entre os dispositivos pareados.")
    val data = encode(label, protocol, widthMm)
    try {
      sendRfcomm(device, data, insecure = false)
    } catch (first: IOException) {
      try {
        sendRfcomm(device, data, insecure = true)
      } catch (_: IOException) {
        throw first
      }
    }
  }

  private fun sendRfcomm(device: BluetoothDevice, data: ByteArray, insecure: Boolean) {
    val timer = Executors.newSingleThreadScheduledExecutor()
    try {
      val socket = if (insecure) {
        device.createInsecureRfcommSocketToServiceRecord(serial)
      } else {
        device.createRfcommSocketToServiceRecord(serial)
      }
      socket.use { s ->
        val deadline = timer.schedule({ try { s.close() } catch (_: IOException) { } }, 20, TimeUnit.SECONDS)
        try {
          s.connect()
          s.outputStream.write(data)
          s.outputStream.flush()
          Thread.sleep(250)
        } finally { deadline.cancel(false) }
      }
    } finally { timer.shutdownNow() }
  }

  fun sendNetwork(host: String, port: Int, label: CountLabel, protocol: String = "zpl", widthMm: Int = 60) {
    val cleanHost = host.trim()
    require(cleanHost.isNotEmpty()) { "Informe o IP ou endereço de rede da impressora." }
    require(port in 1..65535) { "Informe uma porta de rede válida (ex.: 9100)." }
    val data = encode(label, protocol, widthMm)
    Socket().use { socket ->
      socket.soTimeout = 15_000
      socket.connect(InetSocketAddress(cleanHost, port), 10_000)
      socket.getOutputStream().apply {
        write(data)
        flush()
      }
      Thread.sleep(150)
    }
  }

  internal fun rasterZpl(label: CountLabel, widthMm: Int = 60): String =
    encode(label, "zpl", widthMm).toString(Charsets.US_ASCII)

  internal fun encode(label: CountLabel, protocol: String = "zpl", widthMm: Int = 60): ByteArray {
    val raster = rasterize(label, widthMm)
    return when (protocol.trim().lowercase()) {
      "zpl", "" -> encodeZpl(raster)
      "tspl" -> encodeTspl(raster)
      "cpcl" -> encodeCpcl(raster)
      "escpos" -> encodeEscPos(raster)
      "epl" -> encodeEpl(raster)
      else -> error("Linguagem de impressão não suportada: $protocol.")
    }
  }

  internal fun rasterize(label: CountLabel, widthMm: Int = 60): RasterImage {
    val (width, height, physW, physH, rotated) = when (widthMm) {
      58 -> intArrayOf(384, 576, 58, 72, 1)
      80 -> intArrayOf(576, 384, 80, 48, 0)
      100 -> intArrayOf(800, 480, 100, 60, 0)
      else -> intArrayOf(480, 720, 60, 90, 1)
    }
    val image = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    try {
      val canvas = Canvas(image)
      canvas.drawColor(Color.WHITE)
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
      val bytesPerRow = width / 8
      val out = ByteArray(bytesPerRow * height)
      val row = IntArray(width)
      var pos = 0
      for (y in 0 until height) {
        image.getPixels(row, 0, width, 0, y, width, 1)
        for (start in 0 until width step 8) {
          var value = 0
          for (i in 0..7) {
            value = (value shl 1) or (if (Color.red(row[start + i]) < 128) 1 else 0)
          }
          out[pos++] = value.toByte()
        }
      }
      return RasterImage(width, height, physW, physH, out)
    } finally { image.recycle() }
  }

  private fun toHex(bytes: ByteArray): String = buildString(bytes.size * 2) {
    for (b in bytes) {
      val v = b.toInt() and 0xFF
      append(hex[v ushr 4])
      append(hex[v and 15])
    }
  }

  private fun invertBits(bytes: ByteArray): ByteArray =
    ByteArray(bytes.size) { i -> (bytes[i].toInt().inv() and 0xFF).toByte() }

  private fun encodeZpl(r: RasterImage): ByteArray {
    val zpl = buildString(r.monoBlack1.size * 2 + 96) {
      append("^XA^LH0,0^FWN^PON^PW${r.width}^LL${r.height}^FO0,0^GFA,${r.monoBlack1.size},${r.monoBlack1.size},${r.bytesPerRow},")
      append(toHex(r.monoBlack1))
      append("^FS^PQ1^XZ")
    }
    return zpl.toByteArray(Charsets.US_ASCII)
  }

  private fun encodeTspl(r: RasterImage): ByteArray {
    val out = ByteArrayOutputStream(r.monoBlack1.size + 128)
    val header = "SIZE ${r.widthMm} mm,${r.heightMm} mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 1\r\nCLS\r\nBITMAP 0,0,${r.bytesPerRow},${r.height},0,"
    out.write(header.toByteArray(Charsets.US_ASCII))
    out.write(invertBits(r.monoBlack1))
    out.write("\r\nPRINT 1,1\r\n".toByteArray(Charsets.US_ASCII))
    return out.toByteArray()
  }

  private fun encodeCpcl(r: RasterImage): ByteArray {
    val cpcl = buildString(r.monoBlack1.size * 2 + 96) {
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
    out.write(byteArrayOf(0x1B, 0x40)) // ESC @ (init)
    out.write(byteArrayOf(0x1B, 0x61, 0x01)) // ESC a 1 (center)
    val xL = (r.bytesPerRow and 0xFF).toByte()
    val xH = ((r.bytesPerRow ushr 8) and 0xFF).toByte()
    val yL = (r.height and 0xFF).toByte()
    val yH = ((r.height ushr 8) and 0xFF).toByte()
    out.write(byteArrayOf(0x1D, 0x76, 0x30, 0x00, xL, xH, yL, yH)) // GS v 0
    out.write(r.monoBlack1)
    out.write(byteArrayOf(0x1B, 0x64, 0x04)) // ESC d 4 (feed)
    out.write(byteArrayOf(0x1D, 0x56, 0x42, 0x00)) // GS V 66 0 (partial cut if available)
    return out.toByteArray()
  }

  private fun encodeEpl(r: RasterImage): ByteArray {
    val out = ByteArrayOutputStream(r.monoBlack1.size + 96)
    val header = "\nN\nq${r.width}\nQ${r.height},24\nGW0,0,${r.bytesPerRow},${r.height},"
    out.write(header.toByteArray(Charsets.US_ASCII))
    out.write(invertBits(r.monoBlack1))
    out.write("\nP1\n".toByteArray(Charsets.US_ASCII))
    return out.toByteArray()
  }
}

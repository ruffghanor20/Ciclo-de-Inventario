package expo.modules.inventorylabel

import android.content.Context
import android.print.PrintAttributes
import android.print.PrintManager
import android.util.Base64
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.FileNotFoundException
import java.security.MessageDigest

class InventoryLabelModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("InventoryLabel")
    AsyncFunction("paired") {
      BluetoothPrinter.paired(requireNotNull(appContext.reactContext))
    }
    AsyncFunction("sendBluetooth") { payload: String, quantity: String, address: String, protocol: String?, widthMm: Int? ->
      BluetoothPrinter.send(
        requireNotNull(appContext.reactContext),
        address,
        CountLabel(payload, quantity),
        protocol ?: "zpl",
        widthMm ?: 60
      )
    }
    AsyncFunction("sendBluetoothConfigured") { payload: String, quantity: String, address: String, configJson: String ->
      BluetoothPrinter.sendConfigured(
        requireNotNull(appContext.reactContext),
        address,
        CountLabel(payload, quantity),
        LabelPrintConfig.fromJson(configJson)
      )
    }
    AsyncFunction("diagnoseBluetooth") { address: String ->
      BluetoothPrinter.diagnose(requireNotNull(appContext.reactContext), address)
    }
    Function("readBundledInventoryWorkbook") { key: String ->
      val assetName = when (key) {
        "catalog" -> "embedded-inventory/catalog.xlsx"
        "fixedPositions" -> "embedded-inventory/fixed-positions.xlsx"
        else -> error("Base embutida desconhecida.")
      }
      val bytes = try {
        requireNotNull(appContext.reactContext).assets.open(assetName).use { it.readBytes() }
      } catch (_: FileNotFoundException) {
        null
      }
      bytes?.let {
        mapOf(
          "fileName" to assetName.substringAfterLast('/'),
          "sha256" to MessageDigest.getInstance("SHA-256")
            .digest(it)
            .joinToString("") { byte -> "%02x".format(byte.toInt() and 0xff) },
          "base64" to Base64.encodeToString(it, Base64.NO_WRAP)
        )
      }
    }
    AsyncFunction("sendNetwork") { payload: String, quantity: String, host: String, port: Int, protocol: String?, widthMm: Int? ->
      BluetoothPrinter.sendNetwork(
        host,
        port,
        CountLabel(payload, quantity),
        protocol ?: "zpl",
        widthMm ?: 60
      )
    }
    AsyncFunction("print") { payload: String, displayQuantity: String ->
      val activity = appContext.currentActivity ?: error("Reabra o coletor para imprimir.")
      val label = CountLabel(payload, displayQuantity)
      val manager = activity.getSystemService(Context.PRINT_SERVICE) as? PrintManager
        ?: error("Serviço de impressão indisponível no coletor.")
      val attributes = PrintAttributes.Builder()
        .setMediaSize(PrintAttributes.MediaSize("LABEL_60_90", "Etiqueta 60 × 90 mm", 2362, 3543))
        .setResolution(PrintAttributes.Resolution("LABEL_203", "203 dpi", 203, 203))
        .setColorMode(PrintAttributes.COLOR_MODE_MONOCHROME)
        .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
        .build()
      manager.print("Contagem " + label.uc, LabelPrintAdapter(activity, label), attributes)
      Unit
    }.runOnQueue(Queues.MAIN)
  }
}

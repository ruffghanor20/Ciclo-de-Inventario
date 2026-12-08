import { requireOptionalNativeModule } from 'expo';
import { Platform, PermissionsAndroid } from 'react-native';
import { db } from '../db/database';
import type { PalletCount } from '../db/palletDB';

export type PrinterProtocol = 'zpl' | 'tspl' | 'cpcl' | 'escpos' | 'epl';
export type PrinterConnection = 'bluetooth' | 'network';
export type PrinterWidthMm = 58 | 60 | 80 | 100;

export const PRINTER_PROTOCOLS: { id: PrinterProtocol; label: string; hint: string }[] = [
  { id: 'zpl', label: 'ZPL', hint: 'Zebra (ZQ, ZD, ZT, GC), Honeywell e compatíveis' },
  { id: 'tspl', label: 'TSPL', hint: 'Elgin L42, TSC, Argox, Bematech, Xprinter, Gprinter' },
  { id: 'cpcl', label: 'CPCL', hint: 'Portáteis Zebra, Urovo, Bixolon, Honeywell, HPRT, Sewoo' },
  { id: 'escpos', label: 'ESC/POS', hint: 'Térmicas 58/80 mm (Epson, Elgin, Bematech, Rongta, genéricas)' },
  { id: 'epl', label: 'EPL', hint: 'Argox OS-214 (PPLB) e Zebra EPL' },
];

export const PRINTER_WIDTHS: PrinterWidthMm[] = [58, 60, 80, 100];

export type Printer = {
  name: string;
  address: string;
  connection?: PrinterConnection;
  protocol?: PrinterProtocol;
  port?: number;
  widthMm?: PrinterWidthMm;
};

type NativePrinter = {
  paired(): Promise<Printer[]>;
  print(payload: string, quantity: string): Promise<void>;
  sendBluetooth(payload: string, quantity: string, address: string, protocol: string, widthMm: number): Promise<void>;
  sendNetwork(payload: string, quantity: string, host: string, port: number, protocol: string, widthMm: number): Promise<void>;
};
const nativeModule = Platform.OS === 'android' ? requireOptionalNativeModule<NativePrinter>('InventoryLabel') : null;
const key = 'inventario_zebra';
function nativePrinter() {
  if (!nativeModule) throw new Error('A impressão térmica está disponível no APK Android do inventário.');
  return nativeModule;
}

async function bluetoothAccess() {
  if (Platform.OS === 'android' && Number(Platform.Version) >= 31) {
    const status = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
    if (status !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('Permita o acesso a dispositivos por perto para usar a impressora Bluetooth pareada.');
  }
}

export async function pairedPrinters(): Promise<Printer[]> {
  await bluetoothAccess();
  return nativePrinter().paired();
}

export function preferredPrinter(): Printer | null {
  const row = db.getFirstSync<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [key]);
  if (!row?.value) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

export function setPreferredPrinter(printer: Printer | null) {
  db.withTransactionSync(() => {
    db.runSync('DELETE FROM app_settings WHERE key = ?', [key]);
    if (printer) db.runSync('INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)',
      [key, JSON.stringify(printer), new Date().toISOString()]);
  });
}

export async function printPallet(entry: PalletCount, printer: Printer | null) {
  const { codigo, descricao, quantidade, endereco, uc } = entry;
  const payload = JSON.stringify({ codigo, descricao, quantidade, endereco, uc });
  const display = String(quantidade).replace('.', ',');
  if (printer) {
    const protocol = printer.protocol ?? 'zpl';
    const widthMm = printer.widthMm ?? 60;
    if (printer.connection === 'network') {
      await nativePrinter().sendNetwork(payload, display, printer.address, printer.port ?? 9100, protocol, widthMm);
    } else {
      await bluetoothAccess();
      await nativePrinter().sendBluetooth(payload, display, printer.address, protocol, widthMm);
    }
  } else {
    await nativePrinter().print(payload, display);
  }
}

import { requireOptionalNativeModule } from 'expo';
import { PermissionsAndroid, Platform } from 'react-native';
import type { PalletCount } from '../db/palletDB';
import {
  nativeZq630Config,
  ZQ630_PROFILE,
  type Printer,
  type PrinterProtocol,
  type PrinterWidthMm,
} from './printerProfile';

export type {
  LabelRotation,
  Printer,
  PrinterConnection,
  PrinterProtocol,
  PrinterWidthMm,
  ZebraLabelLayout,
  ZebraProtocol,
} from './printerProfile';
export {
  createZq630Printer,
  DEFAULT_ZQ630_LAYOUT,
  mmToDots203,
  normalizeZq630Layout,
  ZQ630_DPI,
  ZQ630_PRESETS,
  ZQ630_PROFILE,
} from './printerProfile';
export { preferredPrinter, setPreferredPrinter } from './printerSettings';

export const PRINTER_PROTOCOLS: { id: PrinterProtocol; label: string; hint: string }[] = [
  { id: 'zpl', label: 'ZPL', hint: 'Zebra (ZQ, ZD, ZT, GC), Honeywell e compatíveis' },
  { id: 'tspl', label: 'TSPL', hint: 'Elgin L42, TSC, Argox, Bematech, Xprinter, Gprinter' },
  { id: 'cpcl', label: 'CPCL', hint: 'Portáteis Zebra, Urovo, Bixolon, Honeywell, HPRT, Sewoo' },
  { id: 'escpos', label: 'ESC/POS', hint: 'Térmicas 58/80 mm (Epson, Elgin, Bematech, Rongta, genéricas)' },
  { id: 'epl', label: 'EPL', hint: 'Argox OS-214 (PPLB) e Zebra EPL' },
];

export const PRINTER_WIDTHS: PrinterWidthMm[] = [58, 60, 80, 100];

export type PrintReceipt = {
  transport: 'android-service' | 'bluetooth' | 'network';
  transmission: 'prepared' | 'sent';
  confirmation: 'not-confirmed';
  bytes?: number;
  protocol?: string;
};

export type PrinterDiagnostic = {
  responseReceived: boolean;
  ready: boolean | null;
  mediaOut: boolean | null;
  headOpen: boolean | null;
  paused: boolean | null;
  message: string;
};

type NativePrinter = {
  paired(): Promise<Printer[]>;
  print(payload: string, quantity: string): Promise<void>;
  sendBluetooth(payload: string, quantity: string, address: string, protocol: string, widthMm: number): Promise<void>;
  sendNetwork(payload: string, quantity: string, host: string, port: number, protocol: string, widthMm: number): Promise<void>;
  sendBluetoothConfigured(payload: string, quantity: string, address: string, config: string): Promise<PrintReceipt>;
  diagnoseBluetooth(address: string): Promise<PrinterDiagnostic>;
};

const nativeModule = Platform.OS === 'android' ? requireOptionalNativeModule<NativePrinter>('InventoryLabel') : null;

function nativePrinter() {
  if (!nativeModule) throw new Error('A impressão térmica está disponível no APK Android do inventário.');
  return nativeModule;
}

async function bluetoothAccess() {
  if (Platform.OS === 'android' && Number(Platform.Version) >= 31) {
    const status = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
    if (status !== PermissionsAndroid.RESULTS.GRANTED) {
      throw new Error('Permita o acesso a dispositivos por perto para usar a impressora Bluetooth pareada.');
    }
  }
}

export async function pairedPrinters(): Promise<Printer[]> {
  await bluetoothAccess();
  return nativePrinter().paired();
}

async function sendPayload(payload: string, displayQuantity: string, printer: Printer | null): Promise<PrintReceipt> {
  if (!printer) {
    await nativePrinter().print(payload, displayQuantity);
    return { transport: 'android-service', transmission: 'prepared', confirmation: 'not-confirmed' };
  }

  if (printer.profile === ZQ630_PROFILE) {
    if ((printer.connection ?? 'bluetooth') !== 'bluetooth') {
      throw new Error('O perfil Zebra ZQ630 usa conexão Bluetooth clássica direta.');
    }
    await bluetoothAccess();
    return nativePrinter().sendBluetoothConfigured(
      payload,
      displayQuantity,
      printer.address,
      nativeZq630Config(printer),
    );
  }

  const protocol = printer.protocol ?? 'zpl';
  const widthMm = printer.widthMm ?? 60;
  if (printer.connection === 'network') {
    await nativePrinter().sendNetwork(payload, displayQuantity, printer.address, printer.port ?? 9100, protocol, widthMm);
    return { transport: 'network', transmission: 'sent', confirmation: 'not-confirmed', protocol };
  }

  await bluetoothAccess();
  await nativePrinter().sendBluetooth(payload, displayQuantity, printer.address, protocol, widthMm);
  return { transport: 'bluetooth', transmission: 'sent', confirmation: 'not-confirmed', protocol };
}

export async function printPallet(entry: PalletCount, printer: Printer | null): Promise<PrintReceipt> {
  const { codigo, descricao, quantidade, endereco, uc } = entry;
  const payload = JSON.stringify({ codigo, descricao, quantidade, endereco, uc });
  return sendPayload(payload, String(quantidade).replace('.', ','), printer);
}

export async function printTestLabel(printer: Printer): Promise<PrintReceipt> {
  if (printer.profile !== ZQ630_PROFILE) throw new Error('Ative o perfil Zebra ZQ630 · 203 dpi para imprimir o teste.');
  const payload = JSON.stringify({
    codigo: 'TESTE-ZQ630',
    descricao: 'ETIQUETA DE TESTE — SEM CONTAGEM',
    quantidade: 10,
    endereco: 'POSICAO.TESTE',
    uc: 'SEM-UC',
  });
  return sendPayload(payload, '10', printer);
}

export async function diagnosePrinter(printer: Printer): Promise<PrinterDiagnostic> {
  if (printer.profile !== ZQ630_PROFILE || (printer.connection ?? 'bluetooth') !== 'bluetooth') {
    throw new Error('O diagnóstico está disponível no perfil Zebra ZQ630 por Bluetooth.');
  }
  await bluetoothAccess();
  return nativePrinter().diagnoseBluetooth(printer.address);
}

export function printReceiptMessage(receipt: PrintReceipt, printer: Printer | null): string {
  if (receipt.transmission === 'prepared') {
    return 'Etiqueta preparada para o serviço de impressão do Android; a impressão física ainda não foi confirmada.';
  }
  return `Dados enviados para ${printer?.name ?? 'a impressora'}; a transmissão terminou, mas a impressão física não foi confirmada.`;
}

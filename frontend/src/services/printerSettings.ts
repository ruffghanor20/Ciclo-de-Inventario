import { db } from '../db/database';
import { parseStoredPrinter, type Printer } from './printerProfile';

const PRINTER_KEY = 'inventario_zebra';

export function preferredPrinter(): Printer | null {
  const row = db.getFirstSync<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [PRINTER_KEY]);
  return parseStoredPrinter(row?.value);
}

export function setPreferredPrinter(printer: Printer | null): void {
  db.withTransactionSync(() => {
    db.runSync('DELETE FROM app_settings WHERE key = ?', [PRINTER_KEY]);
    if (printer) {
      db.runSync(
        'INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)',
        [PRINTER_KEY, JSON.stringify(printer), new Date().toISOString()],
      );
    }
  });
}

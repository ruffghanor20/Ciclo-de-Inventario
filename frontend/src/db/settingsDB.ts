import { db } from './database';

const USERNAME_KEY = 'username';

export function getSetting(key: string): string {
  const row = db.getFirstSync<{ value: string }>(
    `SELECT value FROM app_settings WHERE key = ?`,
    [key]
  );
  return String(row?.value ?? '');
}

export function saveSetting(key: string, value: string): void {
  db.runSync(
    `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)`,
    [key, value, new Date().toISOString()]
  );
}

export function getUsername(): string {
  return getSetting(USERNAME_KEY).trim();
}

export function saveUsername(value: string): void {
  saveSetting(USERNAME_KEY, value.trim());
}

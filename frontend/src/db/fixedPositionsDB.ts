import { db } from './database';
import type { DatabaseAdapter } from './database.types';
import { getItemByCode, type StockItem } from './itemsDB';
import { normalizeFixedPosition } from '../utils/palletRules';

export interface FixedPositionMapping {
  endereco: string;
  codigo: string;
  updated_at: string;
}

export function initFixedPositions(database: DatabaseAdapter): void {
  database.execSync(`CREATE TABLE IF NOT EXISTS fixed_position_materials (
    endereco TEXT PRIMARY KEY,
    codigo TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  database.execSync('CREATE INDEX IF NOT EXISTS idx_fixed_position_codigo ON fixed_position_materials(codigo)');
}

export function replaceFixedPositions(mappings: Array<{ endereco: string; codigo: string }>): void {
  const updatedAt = new Date().toISOString();
  db.withTransactionSync(() => {
    db.runSync('DELETE FROM fixed_position_materials WHERE endereco != ?', ['']);
    for (const mapping of mappings) {
      db.runSync(
        'INSERT INTO fixed_position_materials (endereco, codigo, updated_at) VALUES (?, ?, ?)',
        [mapping.endereco, mapping.codigo, updatedAt]
      );
    }
  });
}

export function getFixedPosition(rawAddress: string): FixedPositionMapping | null {
  const endereco = normalizeFixedPosition(rawAddress);
  if (!endereco) return null;
  return db.getFirstSync<FixedPositionMapping>(
    'SELECT * FROM fixed_position_materials WHERE endereco = ?',
    [endereco]
  );
}

export function getFixedPositionCount(): number {
  return db.getFirstSync<{ count: number }>(
    'SELECT COUNT(*) AS count FROM fixed_position_materials'
  )?.count ?? 0;
}

export function getFixedPositionMaterial(rawAddress: string): StockItem | null {
  const mapping = getFixedPosition(rawAddress);
  return mapping ? getItemByCode(mapping.codigo) : null;
}


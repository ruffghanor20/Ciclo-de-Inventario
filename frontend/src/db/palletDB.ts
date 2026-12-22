import { db, uuid } from './database';
import type { DatabaseAdapter } from './database.types';
import { getItemByCode, type StockItem } from './itemsDB';
import { getSessionById } from './sessionsDB';
import { parseCountQuantity, parseField } from '../utils/palletRules';
import { getFixedPosition, initFixedPositions } from './fixedPositionsDB';

export interface PalletCount {
  id: string;
  session_id: string;
  codigo: string;
  descricao: string;
  quantidade: number;
  endereco: string;
  uc: string;
  created_at: string;
}

export function initPalletCounts(database: DatabaseAdapter): void {
  database.execSync(`CREATE TABLE IF NOT EXISTS pallet_counts (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL, codigo TEXT NOT NULL,
    descricao TEXT NOT NULL, quantidade REAL NOT NULL CHECK (quantidade >= 0),
    endereco TEXT NOT NULL, uc TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`);
  const schema = database.getFirstSync<{ sql?: string }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'pallet_counts'"
  );
  const oldSchema = schema?.sql?.toLowerCase() ?? '';
  if (oldSchema.includes('length(uc) = 10') || oldSchema.includes('length(trim(uc)) > 0') || oldSchema.includes('unique (session_id, uc, codigo)')) {
    database.withTransactionSync(() => {
      database.execSync('DROP TABLE IF EXISTS pallet_counts_v3');
      database.execSync(`CREATE TABLE pallet_counts_v3 (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, codigo TEXT NOT NULL,
        descricao TEXT NOT NULL, quantidade REAL NOT NULL CHECK (quantidade >= 0),
        endereco TEXT NOT NULL, uc TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      )`);
      database.execSync(`INSERT INTO pallet_counts_v3 (id, session_id, codigo, descricao, quantidade, endereco, uc, created_at)
        SELECT id, session_id, codigo, descricao, quantidade, endereco, uc, created_at FROM pallet_counts`);
      database.execSync('DROP TABLE pallet_counts');
      database.execSync('ALTER TABLE pallet_counts_v3 RENAME TO pallet_counts');
    });
  }
  database.execSync('CREATE INDEX IF NOT EXISTS idx_pallet_history ON pallet_counts(session_id, created_at DESC)');
  database.execSync("CREATE UNIQUE INDEX IF NOT EXISTS idx_pallet_uc_material ON pallet_counts(session_id, uc, codigo) WHERE length(trim(uc)) > 0");
  database.execSync("CREATE UNIQUE INDEX IF NOT EXISTS idx_pallet_fixed_material ON pallet_counts(session_id, endereco, codigo) WHERE length(trim(uc)) = 0");
  database.execSync('CREATE INDEX IF NOT EXISTS idx_stock_codigo_prefix ON stock_items(codigo COLLATE NOCASE)');
  initFixedPositions(database);
}

function fold(text: string) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

export function materialIndex() {
  return db.getAllSync<{ codigo: string; descricao: string }>(
    'SELECT codigo, descricao FROM stock_items WHERE ativo = 1 ORDER BY codigo'
  ).map(row => ({ codigo: row.codigo, text: fold(row.descricao) }));
}

export function suggestMaterials(prefix: string, index?: ReturnType<typeof materialIndex>): StockItem[] {
  const value = prefix.trim();
  if (!value) return [];
  const pattern = value.replace(/[\\%_]/g, '\\$&') + '%';
  const matches = db.getAllSync<StockItem>(
    "SELECT * FROM stock_items WHERE ativo = 1 AND codigo LIKE ? ESCAPE '\\' ORDER BY codigo LIMIT 8",
    [pattern]
  );
  if (matches.length === 8) return matches;
  const terms = fold(value).split(/\s+/);
  const seen = new Set(matches.map(row => row.codigo));
  for (const row of index ?? materialIndex()) {
    if (seen.has(row.codigo) || !terms.every(term => row.text.includes(term))) continue;
    const found = getItemByCode(row.codigo);
    if (found) matches.push(found);
    if (matches.length === 8) break;
  }
  return matches;
}

export function validManualCode(code: string) {
  return /^(?=.*\d)[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/.test(code.trim());
}

export function listPalletCounts(sessionId: string): PalletCount[] {
  return db.getAllSync<PalletCount>(
    'SELECT * FROM pallet_counts WHERE session_id = ? ORDER BY created_at DESC',
    [sessionId]
  );
}

export function getPalletTotal(sessionId: string): number {
  return db.getFirstSync<{ n: number }>('SELECT COUNT(*) AS n FROM pallet_counts WHERE session_id = ?', [sessionId])?.n ?? 0;
}

export function savePalletCount(input: {
  confirmManual?: boolean;
  sessionId: string; codigo: string; quantidade: string; endereco: string; uc: string; editingId?: string;
}): PalletCount {
  const endereco = parseField('endereco', input.endereco);
  const uc = input.uc.trim() ? parseField('uc', input.uc) : '';
  const quantidade = parseCountQuantity(input.quantidade);
  let saved!: PalletCount;
  db.withTransactionSync(() => {
    const session = getSessionById(input.sessionId);
    if (session?.status !== 'aberta') throw new Error('Esta sessão está encerrada. Abra a sessão de inventário desejada.');
    const item = getItemByCode(input.codigo) ?? (input.confirmManual && validManualCode(input.codigo)
      ? { codigo: input.codigo.trim().toUpperCase(), descricao: 'SEM CADASTRO' } : null);
    if (!item) throw new Error('Selecione um material cadastrado.');
    const fixedPosition = getFixedPosition(endereco);
    if (fixedPosition && fixedPosition.codigo !== item.codigo) {
      throw new Error(`A posição ${endereco} está vinculada ao material ${fixedPosition.codigo}.`);
    }
    if (!uc && !fixedPosition) {
      throw new Error('Informe a UC do pallet. A UC só é opcional para uma posição fixa importada.');
    }
    if (uc) {
      const siblings = db.getAllSync<PalletCount>('SELECT * FROM pallet_counts WHERE session_id = ? AND uc = ?', [session.id, uc]);
      for (const other of siblings) {
        if (other.id === input.editingId) continue;
        if (other.endereco !== endereco) throw new Error(`A UC ${uc} já está na posição ${other.endereco} nesta sessão.`);
        if (other.codigo === item.codigo) throw new Error('Material já contado nesta UC. Abra o histórico para corrigir a contagem.');
      }
    } else {
      const siblings = db.getAllSync<PalletCount>(
        "SELECT * FROM pallet_counts WHERE session_id = ? AND endereco = ? AND codigo = ? AND uc = ''",
        [session.id, endereco, item.codigo]
      );
      if (siblings.some(other => other.id !== input.editingId)) {
        throw new Error('Esta posição fixa já foi contada. Abra o histórico para corrigir a contagem.');
      }
    }
    if (input.editingId) {
      const existing = db.getFirstSync<PalletCount>('SELECT * FROM pallet_counts WHERE session_id = ? AND id = ?', [session.id, input.editingId]);
      if (!existing) throw new Error('Contagem não encontrada nesta sessão.');
      db.runSync('UPDATE pallet_counts SET codigo = ?, descricao = ?, quantidade = ?, endereco = ?, uc = ? WHERE id = ?',
        [item.codigo, item.descricao, quantidade, endereco, uc, existing.id]);
      saved = { ...existing, codigo: item.codigo, descricao: item.descricao, quantidade, endereco, uc };
    } else {
      saved = { id: uuid(), session_id: session.id, codigo: item.codigo, descricao: item.descricao, quantidade, endereco, uc, created_at: new Date().toISOString() };
      db.runSync('INSERT INTO pallet_counts (id, session_id, codigo, descricao, quantidade, endereco, uc, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [saved.id, session.id, saved.codigo, saved.descricao, quantidade, endereco, uc, saved.created_at]);
    }
  });
  return saved;
}

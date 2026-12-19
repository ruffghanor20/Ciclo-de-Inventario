import * as XLSX from 'xlsx';
import { db } from '../db/database';
import { createItem, getItemByCode, normalizeCodigo, updateItem } from '../db/itemsDB';
import { replaceFixedPositions } from '../db/fixedPositionsDB';
import {
  adjustToBusinessDay,
  calculateNextCountDate,
  normalizeCurvaABC,
  parseDateToIso,
} from '../utils/countSchedule';
import { parseFixedPositionRows } from './fixedPositionWorkbook';

export type ImportXlsxSummary = {
  created: number;
  updated: number;
  ignored: number;
  fileName: string;
};

export type ImportFixedPositionsSummary = {
  imported: number;
  empty: number;
  ignored: number;
  duplicates: number;
  missingCatalog: number;
  fileName: string;
};

export type InventoryWorkbook = ReturnType<typeof XLSX.read>;

const COLUMN_ALIASES = {
  codigo: ['material', 'codigo', 'código', 'cod', 'code'],
  descricao: ['descricao', 'texto breve de material', 'descrição do material', 'descrição', 'description', 'produto', 'item'],
  categoria: ['categoria', 'category'],
  unidade: ['unidade', 'unit', 'um básica', 'um basica'],
  localizacao: ['localizacao', 'localização', 'local', 'endereco', 'endereço'],
  saldo_sistema: ['saldo_sistema', 'saldo sistema', 'saldo', 'estoque', 'quantidade'],
  estoque_minimo: ['estoque_minimo', 'estoque minimo', 'minimo', 'mínimo'],
  custo_ajuste: ['custo_ajuste', 'custo ajuste', 'custo', 'valor_unitario', 'valor unitario', 'preco', 'preço', '__empty_7'],
  data_contado: ['contado', 'data_contado', 'data contado', 'ultima_contagem', 'última_contagem'],
  curva_abc: ['curva_abc', 'curva abc', 'curva', 'abc'],
  proxima_contagem: ['proxima_contagem', 'próxima_contagem', 'proxima contagem', 'próxima contagem', 'data_recontagem'],
} as const;

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/\s+/g, '_');
}

function parseNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const raw = String(value ?? '').trim();
  if (!raw) return 0;

  const hasComma = raw.includes(',');
  const hasDot = raw.includes('.');
  const normalized = hasComma && hasDot
    ? raw.replace(/\./g, '').replace(',', '.')
    : hasComma
      ? raw.replace(',', '.')
      : raw;

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getColumnValue(row: Record<string, unknown>, aliases: readonly string[]): unknown {
  const rowKeys = Object.keys(row).reduce<Record<string, string>>((acc, key) => {
    acc[normalizeHeader(key)] = key;
    return acc;
  }, {});

  for (const alias of aliases) {
    const realKey = rowKeys[normalizeHeader(alias)];
    if (realKey !== undefined) return row[realKey];
  }
  return '';
}

export function readInventoryWorkbookBase64(base64: string): InventoryWorkbook {
  const data = base64.includes(',') ? base64.substring(base64.indexOf(',') + 1) : base64;
  return XLSX.read(data, { type: 'base64' });
}

export function importFixedPositionsWorkbook(
  workbook: InventoryWorkbook,
  fileName: string,
): ImportFixedPositionsSummary {
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) throw new Error('Planilha sem abas válidas.');
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheetName], {
    header: 1,
    raw: false,
    defval: '',
    blankrows: false,
  }) as unknown[][];
  const parsed = parseFixedPositionRows(rows);
  if (!parsed.mappings.length) {
    throw new Error('Nenhum par válido de posição e material foi encontrado na primeira aba.');
  }
  if (parsed.conflicts) {
    throw new Error(`A planilha tem ${parsed.conflicts} posição(ões) vinculada(s) a materiais diferentes.`);
  }

  replaceFixedPositions(parsed.mappings);
  const missingCatalog = new Set(
    parsed.mappings.filter(mapping => !getItemByCode(mapping.codigo)).map(mapping => mapping.codigo)
  ).size;
  return {
    imported: parsed.mappings.length,
    empty: parsed.empty,
    ignored: parsed.ignored,
    duplicates: parsed.duplicates,
    missingCatalog,
    fileName,
  };
}

export function importFixedPositionsFromBase64(
  base64: string,
  fileName = 'posicoes-fixas.xlsx',
): ImportFixedPositionsSummary {
  return importFixedPositionsWorkbook(readInventoryWorkbookBase64(base64), fileName);
}

export function importItemsWorkbook(
  workbook: InventoryWorkbook,
  fileName: string,
  mode: 'estoque' | 'catalogo' = 'estoque',
): ImportXlsxSummary {
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) throw new Error('Planilha sem abas válidas.');

  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' }) as Record<string, unknown>[];
  const displayed = XLSX.utils.sheet_to_json(sheet, { raw: false, defval: '' }) as Record<string, unknown>[];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: '' }) as unknown[][];
  if (!rows.length) throw new Error('Planilha vazia.');

  if (mode === 'catalogo') {
    const columns = new Set(Object.keys(rows[0]).map(normalizeHeader));
    if (![COLUMN_ALIASES.codigo, COLUMN_ALIASES.descricao].every(aliases => aliases.some(alias => columns.has(normalizeHeader(alias))))) {
      throw new Error('A primeira aba deve ter as colunas Material e Descrição.');
    }
  }

  let created = 0;
  let updated = 0;
  let ignored = 0;

  db.withTransactionSync(() => {
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const rawRow = rawRows[index + 1] ?? [];
      const fallbackColH = Array.isArray(rawRow) ? rawRow[7] : '';
      const rawCode = getColumnValue(row, COLUMN_ALIASES.codigo);
      const displayedCode = String(getColumnValue(displayed[index] ?? {}, COLUMN_ALIASES.codigo)).trim();
      const codigo = normalizeCodigo(typeof rawCode === 'number' && /^0\d+$/.test(displayedCode) ? displayedCode : rawCode);
      if (!codigo) {
        ignored += 1;
        continue;
      }

      const descricaoRaw = String(getColumnValue(row, COLUMN_ALIASES.descricao) ?? '').trim();
      if (mode === 'catalogo' && !descricaoRaw) {
        ignored += 1;
        continue;
      }
      const unit = String(getColumnValue(row, COLUMN_ALIASES.unidade) ?? '').trim();
      const payload = {
        codigo,
        descricao: descricaoRaw || `Item ${codigo}`,
        categoria: String(getColumnValue(row, COLUMN_ALIASES.categoria) ?? '').trim(),
        unidade: unit || 'UN',
        localizacao: String(getColumnValue(row, COLUMN_ALIASES.localizacao) ?? '').trim(),
        saldo_sistema: parseNumber(getColumnValue(row, COLUMN_ALIASES.saldo_sistema)),
        estoque_minimo: parseNumber(getColumnValue(row, COLUMN_ALIASES.estoque_minimo)),
        custo_ajuste: parseNumber(getColumnValue(row, COLUMN_ALIASES.custo_ajuste) || fallbackColH),
        data_contado: parseDateToIso(getColumnValue(row, COLUMN_ALIASES.data_contado)),
        curva_abc: normalizeCurvaABC(getColumnValue(row, COLUMN_ALIASES.curva_abc)),
        proxima_contagem: parseDateToIso(getColumnValue(row, COLUMN_ALIASES.proxima_contagem)),
      };
      if (payload.data_contado && !payload.proxima_contagem) {
        payload.proxima_contagem = calculateNextCountDate(payload.data_contado, payload.curva_abc);
      }
      if (payload.proxima_contagem) payload.proxima_contagem = adjustToBusinessDay(payload.proxima_contagem);

      const existing = getItemByCode(codigo);
      if (existing) {
        if (mode === 'catalogo') {
          updateItem(existing.id, {
            descricao: descricaoRaw,
            unidade: unit || existing.unidade,
            proxima_contagem: existing.proxima_contagem,
          });
        } else {
          updateItem(existing.id, payload);
        }
        updated += 1;
      } else {
        createItem(payload);
        created += 1;
      }
    }
  });

  return { created, updated, ignored, fileName };
}

export function importItemsFromBase64(
  base64: string,
  fileName = 'catalogo-materiais.xlsx',
  mode: 'estoque' | 'catalogo' = 'catalogo',
): ImportXlsxSummary {
  return importItemsWorkbook(readInventoryWorkbookBase64(base64), fileName, mode);
}

import { normalizeFixedPosition } from '../utils/palletRules';

export interface FixedPositionWorkbookResult {
  mappings: Array<{ endereco: string; codigo: string }>;
  empty: number;
  ignored: number;
  duplicates: number;
  conflicts: number;
}

function normalizeMaterialCode(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (/^\d+\.0+$/.test(raw)) return raw.replace(/\.0+$/, '');
  return raw;
}

export function parseFixedPositionRows(rows: unknown[][]): FixedPositionWorkbookResult {
  const byAddress = new Map<string, string>();
  let empty = 0;
  let ignored = 0;
  let duplicates = 0;
  let conflicts = 0;

  for (const row of rows) {
    for (let column = 0; column < row.length - 1; column += 1) {
      const endereco = normalizeFixedPosition(row[column]);
      if (!endereco) continue;

      const codigo = normalizeMaterialCode(row[column + 1]);
      if (!codigo) {
        empty += 1;
        continue;
      }
      if (!/^\d{6,20}$/.test(codigo)) {
        ignored += 1;
        continue;
      }

      const existing = byAddress.get(endereco);
      if (existing === codigo) {
        duplicates += 1;
      } else if (existing) {
        conflicts += 1;
      } else {
        byAddress.set(endereco, codigo);
      }
    }
  }

  return {
    mappings: Array.from(byAddress, ([endereco, codigo]) => ({ endereco, codigo })),
    empty,
    ignored,
    duplicates,
    conflicts,
  };
}


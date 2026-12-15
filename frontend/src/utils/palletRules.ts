export type ScanField = 'endereco' | 'uc';

export function normalizeFixedPosition(raw: unknown): string | null {
  const compact = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[-_/]+/g, '.');
  const match = compact.match(/^((?:NR|NA|NG|NP|NM)\d{2})\.?(\d{1,3})\.?([A-Z])$/);
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null;
}

export function parseField(field: ScanField, raw: string): string {
  let value = raw.trim();
  // A etiqueta gerada pelo próprio coletor também pode ser lida.
  if (value.startsWith('{')) {
    let payload;
    try { payload = JSON.parse(value); } catch { /* mensagem específica do campo abaixo */ }
    value = typeof payload?.[field] === 'string' ? payload[field].trim() : '';
  }
  if (field === 'uc') {
    if (!value || /[\r\n\t]/.test(value)) throw new Error('Informe a UC do pallet.');
    return value;
  }
  const fixedPosition = normalizeFixedPosition(value);
  if (fixedPosition) return fixedPosition;
  if (!/^[\p{L}\d][\p{L}\d ._/-]*$/u.test(value)) {
    throw new Error('Informe o endereço da posição, por exemplo R.13.11.D.');
  }
  return value.toUpperCase();
}

export function parseCountQuantity(raw: string): number {
  const value = raw.trim();
  if (!/^\d+(?:[,.]\d+)?$/.test(value)) {
    throw new Error('Informe a quantidade sem separador de milhar. Exemplo: 1250,5.');
  }
  // Um XLSX armazena apenas 15 algarismos significativos.
  const digits = value.replace(/[.,]/, '').replace(/^0+/, '');
  const number = Number(value.replace(',', '.'));
  if (digits.length > 15 || !Number.isFinite(number) || (digits && number === 0)) {
    throw new Error('Quantidade fora da precisão suportada pelo Excel.');
  }
  return number;
}

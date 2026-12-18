export type PrinterProtocol = 'zpl' | 'tspl' | 'cpcl' | 'escpos' | 'epl';
export type PrinterConnection = 'bluetooth' | 'network';
export type PrinterWidthMm = 58 | 60 | 80 | 100;
export type ZebraProtocol = 'zpl' | 'cpcl';
export type LabelRotation = 0 | 90;

export const ZQ630_PROFILE = 'zq630-203' as const;
export const ZQ630_DPI = 203 as const;
export const ZQ630_DOTS_PER_MM = 8;

export type ZebraLabelLayout = {
  widthMm: number;
  feedLengthMm: number;
  rotation: LabelRotation;
  marginLeftMm: number;
  marginRightMm: number;
  marginTopMm: number;
  marginBottomMm: number;
  offsetXmm: number;
  offsetYmm: number;
  dpi: typeof ZQ630_DPI;
};

export type Printer = {
  name: string;
  address: string;
  connection?: PrinterConnection;
  protocol?: PrinterProtocol;
  port?: number;
  widthMm?: PrinterWidthMm;
  profile?: typeof ZQ630_PROFILE;
  label?: ZebraLabelLayout;
};

export const ZQ630_PRESETS = {
  '60x90': {
    widthMm: 60,
    feedLengthMm: 90,
    rotation: 90 as LabelRotation,
  },
  '90x60': {
    widthMm: 90,
    feedLengthMm: 60,
    rotation: 0 as LabelRotation,
  },
} as const;

export const DEFAULT_ZQ630_LAYOUT: ZebraLabelLayout = {
  ...ZQ630_PRESETS['60x90'],
  marginLeftMm: 3,
  marginRightMm: 3,
  marginTopMm: 3,
  marginBottomMm: 3,
  offsetXmm: 0,
  offsetYmm: 0,
  dpi: ZQ630_DPI,
};

function finite(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function rounded(value: number): number {
  return Math.round(value * 10) / 10;
}

export function mmToDots203(mm: number): number {
  if (!Number.isFinite(mm) || mm <= 0) throw new Error('A medida deve ser maior que zero.');
  return Math.round(mm * ZQ630_DOTS_PER_MM);
}

export function normalizeZq630Layout(input: Partial<ZebraLabelLayout> | undefined): ZebraLabelLayout {
  const widthMm = rounded(clamp(finite(input?.widthMm, DEFAULT_ZQ630_LAYOUT.widthMm), 20, 104));
  const feedLengthMm = rounded(clamp(finite(input?.feedLengthMm, DEFAULT_ZQ630_LAYOUT.feedLengthMm), 20, 300));
  const marginLeftMm = rounded(clamp(finite(input?.marginLeftMm, DEFAULT_ZQ630_LAYOUT.marginLeftMm), 0, 20));
  const marginRightMm = rounded(clamp(finite(input?.marginRightMm, DEFAULT_ZQ630_LAYOUT.marginRightMm), 0, 20));
  const marginTopMm = rounded(clamp(finite(input?.marginTopMm, DEFAULT_ZQ630_LAYOUT.marginTopMm), 0, 20));
  const marginBottomMm = rounded(clamp(finite(input?.marginBottomMm, DEFAULT_ZQ630_LAYOUT.marginBottomMm), 0, 20));
  if (marginLeftMm + marginRightMm >= widthMm - 10) throw new Error('As margens laterais deixam pouca área útil na etiqueta.');
  if (marginTopMm + marginBottomMm >= feedLengthMm - 10) throw new Error('As margens superior e inferior deixam pouca área útil na etiqueta.');
  return {
    widthMm,
    feedLengthMm,
    rotation: input?.rotation === 0 ? 0 : 90,
    marginLeftMm,
    marginRightMm,
    marginTopMm,
    marginBottomMm,
    offsetXmm: rounded(clamp(finite(input?.offsetXmm, 0), -10, 10)),
    offsetYmm: rounded(clamp(finite(input?.offsetYmm, 0), -10, 10)),
    dpi: ZQ630_DPI,
  };
}

export function createZq630Printer(
  device: Pick<Printer, 'name' | 'address'>,
  protocol: ZebraProtocol,
  layout: Partial<ZebraLabelLayout>,
): Printer {
  if (!device.address.trim()) throw new Error('Selecione uma Zebra pareada.');
  return {
    name: device.name.trim() || device.address,
    address: device.address,
    connection: 'bluetooth',
    protocol,
    profile: ZQ630_PROFILE,
    label: normalizeZq630Layout(layout),
  };
}

export function parseStoredPrinter(raw: string | null | undefined): Printer | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Printer>;
    if (!value || typeof value.name !== 'string' || typeof value.address !== 'string') return null;
    if (value.profile === ZQ630_PROFILE) {
      const protocol: ZebraProtocol = value.protocol === 'zpl' ? 'zpl' : 'cpcl';
      return createZq630Printer({ name: value.name, address: value.address }, protocol, value.label ?? {});
    }
    // Perfis gravados por versões anteriores continuam sem campos ou defaults novos.
    return value as Printer;
  } catch {
    return null;
  }
}

export function nativeZq630Config(printer: Printer): string {
  if (printer.profile !== ZQ630_PROFILE) throw new Error('Selecione o perfil Zebra ZQ630 · 203 dpi.');
  const label = normalizeZq630Layout(printer.label);
  return JSON.stringify({
    protocol: printer.protocol === 'zpl' ? 'zpl' : 'cpcl',
    ...label,
  });
}

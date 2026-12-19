import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import * as XLSX from 'xlsx';
import { listPalletCounts } from '../db/palletDB';
import { buildPalletWorkbook } from './palletWorkbook';
import { CountEntry } from '../db/countsDB';
import { getItemByCode } from '../db/itemsDB';
import { Session } from '../db/sessionsDB';
import { getUsername } from '../db/settingsDB';
import {
  importFixedPositionsWorkbook,
  importItemsWorkbook,
  type ImportFixedPositionsSummary,
  type ImportXlsxSummary,
} from './inventoryWorkbookImport';

export {
  importFixedPositionsFromBase64,
  importItemsFromBase64,
} from './inventoryWorkbookImport';
export type { ImportFixedPositionsSummary, ImportXlsxSummary } from './inventoryWorkbookImport';

const XLSX_MIME_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/octet-stream',
];

function sanitizeFileName(value: string): string {
  return value.replace(/[^\w\-]+/g, '_').replace(/_+/g, '_');
}

function getAdjustmentCost(entry: CountEntry): number {
  const unitCost = getItemByCode(entry.codigo)?.custo_ajuste ?? 0;
  return Math.abs(entry.diferenca) * unitCost;
}

function getResponsibleName(session: Session): string {
  const username = getUsername();
  if (username) return username;
  return session.responsavel?.trim() || 'Operador';
}

async function pickXlsxWorkbook(): Promise<{ workbook: ReturnType<typeof XLSX.read>; fileName: string } | null> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: XLSX_MIME_TYPES,
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (picked.canceled || !picked.assets?.length) return null;

  const file = picked.assets[0];
  let workbook: ReturnType<typeof XLSX.read>;
  try {
    const webFile = (file as { file?: File }).file;
    const buffer = webFile
      ? await webFile.arrayBuffer()
      : await (await fetch(file.uri)).arrayBuffer();
    workbook = XLSX.read(buffer, { type: 'array' });
  } catch {
    const base64Raw = await FileSystem.readAsStringAsync(file.uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const base64 = base64Raw.includes(',')
      ? base64Raw.substring(base64Raw.indexOf(',') + 1)
      : base64Raw;
    workbook = XLSX.read(base64, { type: 'base64' });
  }
  return { workbook, fileName: file.name ?? 'planilha.xlsx' };
}

export async function importFixedPositionsFromXLSX(): Promise<ImportFixedPositionsSummary | null> {
  const picked = await pickXlsxWorkbook();
  if (!picked) return null;
  return importFixedPositionsWorkbook(picked.workbook, picked.fileName);
}

export async function exportXLSX(entries: CountEntry[], session: Session): Promise<void> {
  const responsavel = getResponsibleName(session);
  const header = ['Código', 'Descrição', 'Saldo Sistema', 'Contado', 'Diferença', 'Custo do Ajuste', 'Localização', 'Observação', 'Responsável', 'Data/Hora'];
  const rows = entries.map((e) => [
    e.codigo,
    e.descricao,
    e.saldo_sistema,
    e.quantidade_contada,
    e.diferenca,
    getAdjustmentCost(e),
    e.localizacao,
    e.observacao,
    responsavel,
    e.created_at.slice(0, 16).replace('T', ' '),
  ]);

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  XLSX.utils.book_append_sheet(wb, ws, 'Contagem');

  const nome = sanitizeFileName(session.nome);
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const filename = `contagem_${nome}_${date}.xlsx`;

  if (Platform.OS === 'web') {
    XLSX.writeFile(wb, filename);
    return;
  }

  const base64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
  const baseDir = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
  if (!baseDir) throw new Error('Não foi possível acessar diretório de arquivos.');

  const fileUri = `${baseDir}${filename}`;
  await FileSystem.writeAsStringAsync(fileUri, base64, {
    encoding: FileSystem.EncodingType.Base64,
  });

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(fileUri, {
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      dialogTitle: `Exportar ${session.nome}`,
      UTI: 'org.openxmlformats.spreadsheetml.sheet',
    });
  }
}

export async function exportPalletXLSX(session: Session): Promise<string | null> {
  const entries = listPalletCounts(session.id);
  if (!entries.length) throw new Error('A sessão ainda não tem contagens.');
  const workbook = buildPalletWorkbook(entries);
  const stamp = new Date().toISOString().replace(/[-:.]/g, '');
  const filename = `inventario_${sanitizeFileName(session.nome)}_${session.id.slice(0, 8)}_${stamp}.xlsx`;
  if (Platform.OS === 'web') {
    XLSX.writeFile(workbook, filename);
    return filename;
  }
  const base64 = XLSX.write(workbook, { type: 'base64', bookType: 'xlsx', compression: true });
  if (Platform.OS === 'android') {
    const saf = FileSystem.StorageAccessFramework;
    const permission = await saf.requestDirectoryPermissionsAsync();
    if (!permission.granted) return null;
    const file = await saf.createFileAsync(permission.directoryUri, filename, XLSX_MIME_TYPES[0]);
    try {
      await FileSystem.writeAsStringAsync(file, base64, { encoding: FileSystem.EncodingType.Base64 });
    } catch (error) {
      await FileSystem.deleteAsync(file, { idempotent: true }).catch(() => undefined);
      throw error;
    }
  } else {
    if (!FileSystem.documentDirectory) throw new Error('Diretório de documentos indisponível.');
    const file = FileSystem.documentDirectory + filename;
    await FileSystem.writeAsStringAsync(file, base64, { encoding: FileSystem.EncodingType.Base64 });
    if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file, { mimeType: XLSX_MIME_TYPES[0] });
  }
  return filename;
}

export async function importItemsFromXLSX(mode: 'estoque' | 'catalogo' = 'estoque'): Promise<ImportXlsxSummary | null> {
  const picked = await pickXlsxWorkbook();
  if (!picked) return null;
  return importItemsWorkbook(picked.workbook, picked.fileName, mode);
}

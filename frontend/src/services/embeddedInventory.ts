import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { getFixedPositionCount } from '../db/fixedPositionsDB';
import { getTotalItems } from '../db/itemsDB';
import { getSetting, saveSetting } from '../db/settingsDB';
import {
  importFixedPositionsFromBase64,
  importItemsFromBase64,
  type ImportFixedPositionsSummary,
  type ImportXlsxSummary,
} from './inventoryWorkbookImport';

type BundledWorkbook = {
  fileName: string;
  sha256: string;
  base64: string;
};

type EmbeddedInventoryNative = {
  readBundledInventoryWorkbook(key: 'catalog' | 'fixedPositions'): BundledWorkbook | null;
};

export type EmbeddedInventorySeedResult = {
  available: boolean;
  catalog?: ImportXlsxSummary;
  fixedPositions?: ImportFixedPositionsSummary;
  preservedExistingPositions: boolean;
  errors: string[];
};

const CATALOG_HASH_KEY = 'embedded_inventory_catalog_sha256';
const FIXED_POSITIONS_HASH_KEY = 'embedded_inventory_fixed_positions_sha256';

function optionalNativeModule(): EmbeddedInventoryNative | null {
  return Platform.OS === 'android'
    ? requireOptionalNativeModule<EmbeddedInventoryNative>('InventoryLabel')
    : null;
}

export function seedEmbeddedInventoryData(): EmbeddedInventorySeedResult {
  const result: EmbeddedInventorySeedResult = {
    available: false,
    preservedExistingPositions: false,
    errors: [],
  };
  const nativeModule = optionalNativeModule();
  if (!nativeModule) return result;

  const catalog = nativeModule.readBundledInventoryWorkbook('catalog');
  const fixedPositions = nativeModule.readBundledInventoryWorkbook('fixedPositions');
  result.available = Boolean(catalog || fixedPositions);

  if (catalog && getSetting(CATALOG_HASH_KEY) !== catalog.sha256) {
    try {
      result.catalog = importItemsFromBase64(catalog.base64, catalog.fileName, 'catalogo');
      saveSetting(CATALOG_HASH_KEY, catalog.sha256);
    } catch (error) {
      result.errors.push(`Catálogo embutido: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (fixedPositions && getSetting(FIXED_POSITIONS_HASH_KEY) !== fixedPositions.sha256) {
    try {
      if (getFixedPositionCount() > 0) {
        result.preservedExistingPositions = true;
      } else if (getTotalItems() === 0) {
        throw new Error('o catálogo de materiais está vazio; as posições não foram aplicadas.');
      } else {
        result.fixedPositions = importFixedPositionsFromBase64(
          fixedPositions.base64,
          fixedPositions.fileName,
        );
      }
      saveSetting(FIXED_POSITIONS_HASH_KEY, fixedPositions.sha256);
    } catch (error) {
      result.errors.push(`Posições embutidas: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return result;
}

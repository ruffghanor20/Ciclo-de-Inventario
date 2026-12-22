// node --test tests/pallets.test.cjs (Node 22.13+). Exercita as consultas reais em SQLite.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const ts = require('typescript');
const XLSX = require('xlsx');

require.extensions['.ts'] = (mod, file) => {
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  mod._compile(code.outputText, file);
};
const sqlite = new DatabaseSync(':memory:');
const db = {
  execSync: sql => sqlite.exec(sql),
  getFirstSync: (sql, args = []) => sqlite.prepare(sql).get(...args) ?? null,
  getAllSync: (sql, args = []) => sqlite.prepare(sql).all(...args),
  runSync: (sql, args = []) => sqlite.prepare(sql).run(...args),
  withTransactionSync(fn) {
    sqlite.exec('BEGIN');
    try { fn(); sqlite.exec('COMMIT'); }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  },
};
// Mesma interface dos dois adaptadores de banco do app.
const database = require('../src/db/database');
database.db = db;
const { initPalletCounts, listPalletCounts, savePalletCount, suggestMaterials } = require('../src/db/palletDB');
const { getFixedPosition, replaceFixedPositions } = require('../src/db/fixedPositionsDB');
const { parseFixedPositionRows } = require('../src/services/fixedPositionWorkbook');
const { importFixedPositionsFromBase64, importItemsFromBase64 } = require('../src/services/inventoryWorkbookImport');
const { buildPalletWorkbook } = require('../src/services/palletWorkbook');
const { createZq630Printer, mmToDots203, parseStoredPrinter, ZQ630_PROFILE } = require('../src/services/printerProfile');
const { preferredPrinter, setPreferredPrinter } = require('../src/services/printerSettings');
const { normalizeFixedPosition, parseField, parseCountQuantity } = require('../src/utils/palletRules');
const { deleteSession } = require('../src/db/sessionsDB');
sqlite.exec(`CREATE TABLE stock_items (
    id TEXT PRIMARY KEY, codigo TEXT UNIQUE NOT NULL, descricao TEXT NOT NULL,
    categoria TEXT DEFAULT '', unidade TEXT DEFAULT 'UN', localizacao TEXT DEFAULT '',
    saldo_sistema REAL DEFAULT 0, estoque_minimo REAL DEFAULT 0, custo_ajuste REAL DEFAULT 0,
    data_contado TEXT, curva_abc TEXT DEFAULT 'C', proxima_contagem TEXT,
    ativo INTEGER DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  INSERT INTO stock_items (id, codigo, descricao, ativo, created_at, updated_at) VALUES
    ('item-1', '000123', 'Conexão Ø 25 mm "A&B"', 1, '2026-01-01', '2026-01-01'),
    ('item-2', 'M_1', 'União', 1, '2026-01-01', '2026-01-01'),
    ('item-3', 'M01', 'Bucha', 1, '2026-01-01', '2026-01-01');
  CREATE TABLE inventory_sessions (id TEXT PRIMARY KEY, status TEXT);
  INSERT INTO inventory_sessions VALUES ('aberta', 'aberta'), ('separada', 'aberta'), ('fixa', 'aberta'), ('fechada', 'fechada');
  CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT NOT NULL);
  CREATE TABLE count_entries (session_id TEXT, codigo TEXT);
  INSERT INTO count_entries VALUES ('aberta','LEGADO');`);
initPalletCounts(db);
initPalletCounts(db);
const base = { sessionId: 'aberta', codigo: '000123', endereco: 'r.13.11.d', uc: '0000000123', quantidade: '12,50' };

test('prefixo literal, seleção e leitura de endereço e UC sem limite de 10 caracteres', () => {
  assert.deepEqual(suggestMaterials('0001').map(x => x.codigo), ['000123']);
  assert.deepEqual(suggestMaterials('M_').map(x => x.codigo), ['M_1']);
  assert.deepEqual(suggestMaterials('M%'), []);
  assert.deepEqual(suggestMaterials('25 conexao').map(x => x.codigo), ['000123']);
  assert.deepEqual(suggestMaterials('uniao').map(x => x.codigo), ['M_1']);
  assert.equal(parseField('uc', '0000000123\r\n'), '0000000123');
  assert.equal(parseField('uc', '123'), '123');
  assert.equal(parseField('uc', '00000001234567890123'), '00000001234567890123');
  assert.equal(parseField('uc', 'AB0000000123'), 'AB0000000123');
  assert.equal(parseField('endereco', 'r.13.11.d'), 'R.13.11.D');
  assert.equal(parseField('endereco', 'NG99102.A'), 'NG99.102.A');
  assert.equal(normalizeFixedPosition('NR99.14 .C'), 'NR99.14.C');
  assert.equal(normalizeFixedPosition('NR98.111C'), 'NR98.111.C');
  assert.throws(() => parseField('uc', ''));
  assert.throws(() => parseField('uc', '   '));
  assert.throws(() => parseField('endereco', ''));
  assert.equal(parseField('uc', JSON.stringify(base)), base.uc);
});

test('migração automática do banco legado conserva dados e passa a aceitar UC vazia', () => {
  const legacy = new DatabaseSync(':memory:');
  const legacyDb = {
    execSync: sql => legacy.exec(sql),
    getFirstSync: (sql, args = []) => legacy.prepare(sql).get(...args) ?? null,
    getAllSync: (sql, args = []) => legacy.prepare(sql).all(...args),
    runSync: (sql, args = []) => legacy.prepare(sql).run(...args),
    withTransactionSync(fn) {
      legacy.exec('BEGIN');
      try { fn(); legacy.exec('COMMIT'); }
      catch (e) { legacy.exec('ROLLBACK'); throw e; }
    },
  };
  legacy.exec(`CREATE TABLE stock_items (codigo TEXT, descricao TEXT, ativo INTEGER);
    CREATE TABLE pallet_counts (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, codigo TEXT NOT NULL,
      descricao TEXT NOT NULL, quantidade REAL NOT NULL CHECK (quantidade >= 0),
      endereco TEXT NOT NULL, uc TEXT NOT NULL CHECK (length(uc) = 10 AND uc NOT GLOB '*[^0-9]*'),
      created_at TEXT NOT NULL, UNIQUE (session_id, uc, codigo)
    );
    INSERT INTO pallet_counts VALUES ('old-1', 'aberta', '000123', 'Item', 5, 'R.13.11.D', '0000000123', '2026-11-24T00:00:00Z');`);
  initPalletCounts(legacyDb);
  legacy.exec(`INSERT INTO pallet_counts VALUES ('new-1', 'aberta', '000123', 'Item', 7, 'R.13.11.D', 'UC-0000000123456789', '2026-11-24T00:01:00Z');`);
  legacy.exec(`INSERT INTO pallet_counts VALUES ('fixed-1', 'aberta', 'M01', 'Bucha', 0, 'NG99.102.A', '', '2026-11-24T00:02:00Z');`);
  assert.equal(legacy.prepare('SELECT COUNT(*) AS n FROM pallet_counts').get().n, 3);
});

test('planilha em blocos relaciona posição ao material e ignora vazios e EXCESSOS', () => {
  const parsed = parseFixedPositionRows([
    ['GAVETEIRO 1', '', '', 'ARMÁRIO 1'],
    ['NG99.102.A', 9900000001, '', 'NA99.01.A', '9900000002'],
    ['NR99.14 .C', '9900000003', '', 'NA99.02.A', ''],
    ['NR98.111C', '9900000004', '', 'NA99.03.A', 'EXCESSOS'],
  ]);
  assert.deepEqual(parsed.mappings, [
    { endereco: 'NG99.102.A', codigo: '9900000001' },
    { endereco: 'NA99.01.A', codigo: '9900000002' },
    { endereco: 'NR99.14.C', codigo: '9900000003' },
    { endereco: 'NR98.111.C', codigo: '9900000004' },
  ]);
  assert.equal(parsed.empty, 1);
  assert.equal(parsed.ignored, 1);
  replaceFixedPositions([
    { endereco: 'NG99.102.A', codigo: 'M01' },
    { endereco: 'NA99.01.A', codigo: '000123' },
  ]);
  assert.equal(getFixedPosition('NG99102.A').codigo, 'M01');
});

test('bases XLSX embutidas carregam catálogo antes da relação posição-material', () => {
  const catalog = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(catalog, XLSX.utils.aoa_to_sheet([
    ['Material', 'Descrição', 'Unidade'],
    ['9900990001', 'ITEM FICTICIO PARA TESTE EMBUTIDO', 'PEC'],
  ]), 'Materiais');
  const catalogResult = importItemsFromBase64(
    XLSX.write(catalog, { type: 'base64', bookType: 'xlsx' }),
    'catalog.xlsx',
    'catalogo',
  );
  assert.equal(catalogResult.created, 1);

  const positions = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(positions, XLSX.utils.aoa_to_sheet([
    ['GAVETEIRO 1', ''],
    ['NG99.102.A', '9900990001'],
  ]), 'Planilha1');
  const positionResult = importFixedPositionsFromBase64(
    XLSX.write(positions, { type: 'base64', bookType: 'xlsx' }),
    'fixed-positions.xlsx',
  );
  assert.equal(positionResult.imported, 1);
  assert.equal(positionResult.missingCatalog, 0);
  assert.equal(getFixedPosition('NG99102.A').codigo, '9900990001');

  replaceFixedPositions([
    { endereco: 'NG99.102.A', codigo: 'M01' },
    { endereco: 'NA99.01.A', codigo: '000123' },
  ]);
});

test('posição fixa preenche material e permite contagem zero sem UC', () => {
  const fixed = savePalletCount({ sessionId: 'fixa', codigo: 'M01', endereco: 'NG99102.A', uc: '', quantidade: '0' });
  assert.equal(fixed.endereco, 'NG99.102.A');
  assert.equal(fixed.uc, '');
  assert.equal(fixed.quantidade, 0);
  assert.throws(
    () => savePalletCount({ sessionId: 'fixa', codigo: 'M01', endereco: 'NG99.102.A', uc: '', quantidade: '1' }),
    /já foi contada/
  );
  assert.throws(
    () => savePalletCount({ sessionId: 'fixa', codigo: '000123', endereco: 'NG99.102.A', uc: '', quantidade: '1' }),
    /vinculada ao material M01/
  );
  assert.throws(
    () => savePalletCount({ sessionId: 'fixa', codigo: 'M01', endereco: 'R.99.01.A', uc: '', quantidade: '1' }),
    /UC só é opcional/
  );
  const sheet = buildPalletWorkbook(listPalletCounts('fixa')).Sheets['Inventário'];
  const cells = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  assert.deepEqual(cells[1], ['M01', 'Bucha', 0, 'NG99.102.A', '', '']);
});

test('exportação preenche o lote inicial para materiais 30000000 e 40000000', () => {
  const common = { id: 'x', session_id: 'fixa', descricao: 'Item', quantidade: 1, endereco: 'P.01', uc: '', created_at: '2026-12-15T00:00:00Z' };
  const workbook = buildPalletWorkbook([
    { ...common, id: 'a', codigo: '3000000012' },
    { ...common, id: 'b', codigo: '4000000109' },
    { ...common, id: 'c', codigo: '9000000001' },
  ]);
  const cells = XLSX.utils.sheet_to_json(workbook.Sheets['Inventário'], { header: 1, defval: '' });
  assert.deepEqual(cells[0], ['Material', 'Descrição', 'Quantidade', 'Endereço', 'UC', 'Lote']);
  assert.equal(cells[1][5], 'inicial');
  assert.equal(cells[2][5], 'inicial');
  assert.equal(cells[3][5], '');
});

test('quantidade digitada, inclusive zero, precisa ser numérica e explícita', () => {
  for (const invalid of ['', ' ', '-1', '1.2.3', '1,2,3', '1e5', '12x', '1234567890123456']) {
    assert.throws(() => parseCountQuantity(invalid));
  }
  assert.equal(parseCountQuantity('0'), 0);
  assert.equal(parseCountQuantity('0,125'), 0.125);
});

test('perfil ZQ630 converte medidas, persiste as duas dimensões e preserva perfil legado', () => {
  assert.equal(mmToDots203(60), 480);
  assert.equal(mmToDots203(90), 720);
  const zebra = createZq630Printer(
    { name: 'ZQ630', address: '00:11:22:33:44:55' },
    'cpcl',
    { widthMm: 90, feedLengthMm: 60, rotation: 0, offsetXmm: 1.5, offsetYmm: -2 },
  );
  assert.equal(zebra.profile, ZQ630_PROFILE);
  assert.equal(zebra.label.widthMm, 90);
  assert.equal(zebra.label.feedLengthMm, 60);
  assert.equal(zebra.label.rotation, 0);
  setPreferredPrinter(zebra);
  assert.deepEqual(preferredPrinter(), zebra);

  const legacy = { name: 'Impressora antiga', address: 'AA:BB', connection: 'bluetooth', protocol: 'zpl', widthMm: 60 };
  setPreferredPrinter(legacy);
  assert.deepEqual(preferredPrinter(), legacy);
  assert.deepEqual(parseStoredPrinter(JSON.stringify(legacy)), legacy);
});

test('pallets distintos, mistos, duplicação, correção e exportação XLSX real', () => {
  const first = savePalletCount(base);
  assert.throws(() => savePalletCount(base), /já contado/);
  assert.throws(() => savePalletCount({ ...base, codigo: 'M_1', endereco: 'R.14.01.A' }), /já está/);
  assert.throws(() => savePalletCount({ ...base, sessionId: 'fechada' }), /encerrada/);
  assert.throws(() => savePalletCount({ ...base, codigo: 'SEM-CADASTRO' }), /cadastrado/);
  savePalletCount({ ...base, uc: '0000000124', endereco: 'R.14.01.A', quantidade: '8' });
  savePalletCount({ ...base, codigo: 'M_1', quantidade: '1' });
  savePalletCount({ ...base, sessionId: 'separada', endereco: 'OUTRA' });
  const edited = savePalletCount({ ...base, quantidade: '11,125', editingId: first.id });
  assert.equal(edited.id, first.id);
  const rows = listPalletCounts('aberta');
  assert.equal(rows.length, 3);
  const bytes = XLSX.write(buildPalletWorkbook(rows), { type: 'buffer', bookType: 'xlsx' });
  const workbook = XLSX.read(bytes, { type: 'buffer' });
  const sheet = workbook.Sheets['Inventário'];
  const cells = XLSX.utils.sheet_to_json(sheet, { header: 1 });
  assert.deepEqual(cells[0], ['Material', 'Descrição', 'Quantidade', 'Endereço', 'UC', 'Lote']);
  const i = cells.findIndex(row => row[0] === base.codigo && row[4] === base.uc);
  assert.deepEqual(cells[i], [base.codigo, 'Conexão Ø 25 mm "A&B"', 11.125, 'R.13.11.D', base.uc, '']);
  for (const col of ['A','B','D','E','F']) assert.equal(sheet[col + (i + 1)].t, 's');
  assert.equal(sheet['C' + (i + 1)].t, 'n');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM count_entries').get().n, 1);
  deleteSession('separada');
  assert.equal(listPalletCounts('separada').length, 0);
  assert.equal(listPalletCounts('aberta').length, 3);
});

test('código manual exige confirmação e mantém zeros, histórico e duplicidade', () => {
  sqlite.exec("INSERT INTO inventory_sessions VALUES ('manual','aberta')");
  const input = { ...base, sessionId: 'manual', codigo: '0099998811' };
  assert.throws(() => savePalletCount(input), /cadastrado/);
  input.confirmManual = true;
  assert.throws(() => savePalletCount({ ...input, codigo: 'filme 11' }), /cadastrado/);
  const entry = savePalletCount(input);
  assert.equal(entry.codigo, input.codigo);
  assert.equal(entry.descricao, 'SEM CADASTRO');
  assert.throws(() => savePalletCount(input), /já contado/);
  savePalletCount({ ...input, editingId: entry.id, quantidade: '8' });
  assert.equal(listPalletCounts('manual')[0].quantidade, 8);
  assert.deepEqual(suggestMaterials(input.codigo), []);
});

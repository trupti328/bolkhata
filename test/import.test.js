import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../public/lib/ledger.js';
import { buildSampleState } from '../public/lib/seed.js';
import { MAX_IMPORT_ROWS, parseExpiry, normalizeUnit, parseImportRows, applyImport, buildTemplateCsv, CSV_READ, isCsvFile, stripBom } from '../public/lib/import.js';
import fs from 'node:fs';
import vm from 'node:vm';

const NOW = new Date(2026, 11, 13, 10, 0, 0);

test('matches headers in English, Hindi and Marathi in any column order ignoring case and extra spaces', () => {
  const enRows = [
    ['  Selling   Price ', '  ITEM NAME ', ' qty ', ' IKAI ', ' party ', ' best before ', ' purchase price ', ' min '],
    ['45', 'Sugar', '40', 'kg', 'Patil Traders', '30/06/2027', '38', '10'],
  ];
  const hiRows = [
    ['इकाई', 'भाव', 'सामान', 'स्टॉक', 'खरीद', 'एक्सपायरी', 'सप्लायर', 'न्यूनतम'],
    ['किलो', '60', 'चावल', '25', '50', '15/08/2027', 'शर्मा ट्रेडर्स', '8'],
  ];
  const mrRows = [
    ['माल', 'किंमत', 'एकक'],
    ['तूर डाळ', '140', 'किलो'],
  ];
  const mrNavRows = [
    ['  किंमत  ', '  नाव '],
    ['25', 'मीठ'],
  ];

  const empty = L.emptyState();
  const rEn = parseImportRows(enRows, empty);
  assert.equal(rEn.problems.length, 0);
  assert.equal(rEn.ready.length, 1);
  assert.equal(rEn.ready[0].name, 'Sugar');
  assert.equal(rEn.ready[0].price, 4500);
  assert.equal(rEn.ready[0].unit, 'kg');
  assert.equal(rEn.ready[0].stockQ, 40 * L.Q);
  assert.equal(rEn.ready[0].costPerUnit, 3800);
  assert.equal(rEn.ready[0].expiry, '2027-06-30');
  assert.equal(rEn.ready[0].supplier, 'Patil Traders');
  assert.equal(rEn.ready[0].reorderAt, 10);

  const rHi = parseImportRows(hiRows, empty, { lang: 'hi' });
  assert.equal(rHi.problems.length, 0);
  assert.equal(rHi.ready[0].price, 6000);
  assert.equal(rHi.ready[0].unit, 'kg');
  assert.equal(rHi.ready[0].expiry, '2027-08-15');

  const rMr = parseImportRows(mrRows, empty, { lang: 'mr' });
  assert.equal(rMr.problems.length, 0);
  assert.equal(rMr.ready[0].price, 14000);

  const rMr2 = parseImportRows(mrNavRows, empty, { lang: 'mr' });
  assert.equal(rMr2.problems.length, 0);
  assert.equal(rMr2.ready[0].price, 2500);
});

test('flags missing or invalid selling price, missing name, and missing required headers', () => {
  const empty = L.emptyState();
  const noPriceCol = parseImportRows([['Item', 'Unit'], ['Sugar', 'kg']], empty);
  assert.equal(noPriceCol.ready.length, 0);
  assert.equal(noPriceCol.problems.length, 1);
  assert.equal(noPriceCol.problems[0].row, 1);

  const rows = [
    ['Item', 'Price'],
    ['Sugar', ''],
    ['Rice', 0],
    ['Salt', -10],
    ['Dal', 'abc'],
    ['', 50],
    ['Atta', 45],
  ];
  const res = parseImportRows(rows, empty);
  assert.equal(res.ready.length, 1);
  assert.equal(res.ready[0].name, 'Atta');
  assert.deepEqual(res.problems.map((p) => p.row), [2, 3, 4, 5, 6]);
});

test('maps standard units and falls back to catalog unit or piece with a preview note', () => {
  const cases = [
    ['kg', 'kg'], ['kilo', 'kg'], ['किलो', 'kg'],
    ['g', 'g'], ['gram', 'g'],
    ['litre', 'litre'], ['ltr', 'litre'], ['l', 'litre'], ['L', 'litre'],
    ['ml', 'ml'],
    ['packet', 'packet'], ['pkt', 'packet'],
    ['piece', 'piece'], ['pc', 'piece'], ['pcs', 'piece'], ['nos', 'piece'],
    ['dozen', 'dozen'],
  ];
  for (const [raw, want] of cases) assert.equal(normalizeUnit(raw), want, raw);

  const rows = [
    ['Item', 'Unit', 'Price'],
    ['Sugar', 'bori', 45],
    ['Milk', '', 60],
    ['Special Home Papad', 'dabba', 120],
    ['Mystery Masala Jar', '', 75],
  ];
  const res = parseImportRows(rows, L.emptyState(), { lang: 'en' });
  assert.equal(res.problems.length, 0);
  assert.equal(res.ready[0].unit, 'kg');
  assert.ok(res.ready[0].unitAssumed && res.ready[0].notes.length > 0);
  assert.equal(res.ready[1].unit, 'litre');
  assert.ok(res.ready[1].unitAssumed && res.ready[1].notes.length > 0);
  assert.equal(res.ready[2].unit, 'piece');
  assert.ok(res.ready[2].unitAssumed && res.ready[2].notes[0].includes('dabba'));
  assert.equal(res.ready[3].unit, 'piece');
  assert.ok(res.ready[3].unitAssumed && res.ready[3].notes.length > 0);
});

test('parses Excel serials and Indian day-first expiry dates without month-first flips', () => {
  // 46568 = 2027-06-30 in Excel 1900 date system
  assert.equal(parseExpiry(46568).value, '2027-06-30');
  assert.equal(parseExpiry(1).value, '1900-01-01');
  assert.ok(parseExpiry(60).error, 'Excel phantom leap day serial 60 is rejected');

  // Day-first slash, dash and dot dates (05/03/2027 is 5 March, never 3 May)
  assert.equal(parseExpiry('05/03/2027').value, '2027-03-05');
  assert.equal(parseExpiry('30/06/2027').value, '2027-06-30');
  assert.equal(parseExpiry('05-03-2027').value, '2027-03-05');
  assert.equal(parseExpiry('05.03.27').value, '2027-03-05');
  assert.equal(parseExpiry('2027-09-10').value, '2027-09-10');

  // Month-year formats resolve to the last day of that month
  assert.equal(parseExpiry('03/2027').value, '2027-03-31');
  assert.equal(parseExpiry('02/2027').value, '2027-02-28');
  assert.equal(parseExpiry('02/2028').value, '2028-02-29');
  assert.equal(parseExpiry('Mar 2027').value, '2027-03-31');
  assert.equal(parseExpiry('April 2027').value, '2027-04-30');
  assert.equal(parseExpiry('Feb 2028').value, '2028-02-29');

  // Invalid dates rejected cleanly
  assert.ok(parseExpiry('31/02/2027').error);
  assert.ok(parseExpiry('15/18/2027').error);
  assert.ok(parseExpiry('not-a-date').error);
  assert.equal(parseExpiry('').value, null);
});

test('merges duplicate rows inside one file with a note', () => {
  const rows = [
    ['Item', 'Unit', 'Price', 'Stock', 'Cost', 'Expiry', 'Supplier'],
    ['Sugar', 'kg', 45, 20, 38, '30/06/2027', 'Patil Traders'],
    ['Rice', 'kg', 60, 10, 50, '30/06/2027', 'Patil Traders'],
    ['cheeni', 'kg', 48, 15, 39, '30/06/2027', 'Patil Traders'],
  ];
  const parsed = parseImportRows(rows, L.emptyState(), { lang: 'en' });
  assert.equal(parsed.problems.length, 0);
  assert.equal(parsed.ready.length, 2);
  const sugar = parsed.ready[0];
  assert.equal(sugar.merged, true);
  assert.deepEqual(sugar.rows, [2, 4]);
  assert.equal(sugar.price, 4800);
  assert.equal(sugar.stockQ, 35 * L.Q);
  assert.ok(sugar.notes.some((n) => n.includes('2') && n.includes('4')));

  const applied = applyImport(L.emptyState(), parsed.ready, { now: NOW });
  assert.equal(applied.state.items.length, 2);
  const sugarItem = applied.state.items.find((i) => i.key === 'cheeni');
  assert.equal(L.stockLevels(applied.state).get(sugarItem.id), 35 * L.Q);
});

test('updates existing item price across languages instead of creating duplicates', () => {
  const sample = buildSampleState(NOW);
  const beforeCount = sample.items.length;
  const rows = [
    ['Item', 'Rate'],
    ['Sugar', 52],
    ['साखर', 54],
    ['तांदूळ', 68],
    ['Kaju Special', 850],
  ];
  const parsed = parseImportRows(rows, sample);
  assert.equal(parsed.problems.length, 0);
  const applied = applyImport(sample, parsed.ready, { now: NOW });

  assert.equal(applied.state.items.length, beforeCount + 1);
  assert.equal(applied.updated, 2);
  assert.equal(applied.added, 1);
  assert.equal(applied.state.items.find((i) => i.key === 'cheeni').price, 5400);
  assert.equal(applied.state.items.find((i) => i.key === 'chawal').price, 6800);
});

test('groups stock_in entries by supplier and expiry pair while preserving per-item purchase cost', () => {
  const rows = [
    ['Item', 'Unit', 'Price', 'Stock', 'Cost', 'Expiry', 'Supplier'],
    ['Sugar', 'kg', 45, 40, 38, '30/06/2027', 'Patil Traders'],
    ['Rice', 'kg', 60, 25, 50, '30/06/2027', 'Patil Traders'],
    ['Dal', 'kg', 140, 15, 125, '30/06/2027', 'patil traders'],
    ['Maggi', 'packet', 14, 50, 12, 'Mar 2027', 'Gupta Agency'],
    ['Soap', 'pc', 40, 20, 32, '', ''],
    ['Salt', 'pkt', 25, 30, 20, '', ''],
    ['Bread', 'pkt', 45, '', '', '', ''],
  ];
  const parsed = parseImportRows(rows, L.emptyState());
  assert.equal(parsed.problems.length, 0);
  const applied = applyImport(L.emptyState(), parsed.ready, { now: NOW });

  // 3 groups: (Patil Traders, 2027-06-30), (Gupta Agency, 2027-03-31), (none, none). Bread has no stock.
  assert.equal(applied.stockEntries, 3);
  assert.equal(applied.state.entries.length, 3);

  const id = (key) => applied.state.items.find((i) => i.key === key).id;
  assert.equal(L.lastPurchase(applied.state, id('cheeni')).perUnit, 3800);
  assert.equal(L.lastPurchase(applied.state, id('chawal')).perUnit, 5000);
  assert.equal(L.lastPurchase(applied.state, id('maggi')).perUnit, 1200);
  assert.equal(L.lastPurchase(applied.state, id('namak')).perUnit, 2000);
  assert.equal(L.stockLevels(applied.state).has(id('bread')), false);
});

test('enforces the 3000-row import limit', () => {
  const header = ['Item', 'Price'];
  const atLimit = [header];
  for (let i = 1; i <= MAX_IMPORT_ROWS; i += 1) atLimit.push([`Product ${i}`, 10 + (i % 50)]);
  const ok = parseImportRows(atLimit, L.emptyState());
  assert.equal(ok.problems.length, 0);
  assert.equal(ok.ready.length, MAX_IMPORT_ROWS);

  const overLimit = [...atLimit, ['Product 3001', 20]];
  const rejected = parseImportRows(overLimit, L.emptyState(), { lang: 'en' });
  assert.equal(rejected.ready.length, 0);
  assert.equal(rejected.problems.length, 1);
  assert.equal(rejected.problems[0].code, 'too_many_rows');
  assert.ok(rejected.problems[0].reason.includes('3000'));
});

test('template CSV starts with UTF-8 BOM and has headers plus 3 example rows', () => {
  const csv = buildTemplateCsv();
  assert.ok(csv.startsWith('\uFEFF'));
  const lines = csv.slice(1).trim().split(/\r?\n/);
  assert.equal(lines.length, 4);
  assert.ok(lines[1].includes('Sugar') && lines[1].includes('30/06/2027') && lines[1].includes('Patil Traders'));
});

// The real SheetJS build in public/vendor, read the way app.js reads a picked CSV.
test('a CSV read the app way keeps Hindi headers (no BOM) and day-first dates', (t) => {
  const file = new URL('../public/vendor/xlsx.mini.min.js', import.meta.url);
  if (!fs.existsSync(file)) { t.skip('public/vendor/xlsx.mini.min.js not added'); return; }
  const sandbox = {};
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox);
  const { XLSX } = sandbox;
  assert.equal(isCsvFile('maal.csv'), true);
  assert.equal(isCsvFile('maal.xlsx'), false);
  assert.equal(isCsvFile('download', 'text/csv'), true);
  const csv = 'सामान,दाम,Stock,Expiry\nचीनी,45,5,05/07/2027\nTest C,10,5,12/01/2027\n';
  for (const text of [csv, `\uFEFF${csv}`]) {
    const wb = XLSX.read(stripBom(text), CSV_READ);
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: true });
    assert.equal(rows[0][0], 'सामान');
    const out = parseImportRows(rows, L.emptyState(), { lang: 'hi' });
    assert.equal(out.problems.length, 0);
    assert.deepEqual(out.ready.map((r) => r.stockBatches?.[0]?.expiry ?? r.expiry), ['2027-07-05', '2027-01-12']);
  }
});

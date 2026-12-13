// Parse and apply item spreadsheets (Excel / CSV rows) without touching the DOM.
// Everything returns plain data so the UI can show a preview before saving anything.

import * as L from './ledger.js';
import { findCommonItem } from './catalog.js';
import { UNIT_LABEL } from './format.js';
import { transliterate } from './text.js';

export const MAX_IMPORT_ROWS = 3000;

// How a picked file goes to SheetJS. A CSV goes in as UTF-8 text with every cell kept as written:
// read as bytes, a CSV with no BOM (a Google Sheets download) loses its Hindi headers, and
// SheetJS reads "05/07/2027" month first (7 May) before our day-first parseExpiry() sees it.
export const CSV_READ = { type: 'string', raw: true };
export const isCsvFile = (name = '', type = '') => /\.csv$/i.test(name) || type === 'text/csv';
export const stripBom = (text) => String(text).replace(/^\uFEFF/, '');

const HEADER_MAP = new Map([
  // Item name (required)
  ['item', 'name'], ['name', 'name'], ['naam', 'name'], ['item name', 'name'],
  ['product', 'name'], ['product name', 'name'], ['goods', 'name'],
  ['सामान', 'name'], ['सामान का नाम', 'name'], ['माल', 'name'], ['मालाचे नाव', 'name'],
  ['नाव', 'name'], ['नाम', 'name'], ['वस्तु', 'name'], ['वस्तू', 'name'],
  // Selling price in rupees (required, > 0)
  ['price', 'price'], ['rate', 'price'], ['mrp', 'price'], ['selling price', 'price'],
  ['sale price', 'price'], ['sell price', 'price'], ['daam', 'price'], ['dam', 'price'],
  ['bhav', 'price'], ['price rs', 'price'], ['rate rs', 'price'], ['selling price rs', 'price'],
  ['mrp rs', 'price'], ['भाव', 'price'], ['दाम', 'price'], ['बेचने का दाम', 'price'],
  ['विक्री किंमत', 'price'], ['किंमत', 'price'], ['दर', 'price'], ['मूल्य', 'price'],
  // Unit (optional)
  ['unit', 'unit'], ['units', 'unit'], ['ikai', 'unit'], ['ekak', 'unit'], ['uom', 'unit'],
  ['इकाई', 'unit'], ['एकक', 'unit'],
  // Opening / current stock (optional)
  ['stock', 'stock'], ['qty', 'stock'], ['quantity', 'stock'], ['opening stock', 'stock'],
  ['stock now', 'stock'], ['opening qty', 'stock'], ['count', 'stock'], ['balance', 'stock'],
  ['स्टॉक', 'stock'], ['मात्रा', 'stock'], ['प्रमाण', 'stock'], ['गिनती', 'stock'],
  ['मोजणी', 'stock'], ['शिल्लक', 'stock'],
  // Buying price per unit in rupees (optional)
  ['cost', 'cost'], ['cost price', 'cost'], ['purchase price', 'cost'], ['buy price', 'cost'],
  ['buying price', 'cost'], ['kharid', 'cost'], ['kharedi', 'cost'], ['purchase', 'cost'],
  ['purchase rate', 'cost'], ['cost rs', 'cost'], ['खरीद', 'cost'], ['खरीद दाम', 'cost'],
  ['खरीद का दाम', 'cost'], ['खरेदी', 'cost'], ['खरेदी किंमत', 'cost'], ['खरेदी दर', 'cost'],
  // Expiry date (optional)
  ['expiry', 'expiry'], ['exp', 'expiry'], ['expiry date', 'expiry'], ['exp date', 'expiry'],
  ['best before', 'expiry'], ['use by', 'expiry'], ['एक्सपायरी', 'expiry'],
  ['एक्सपायरी तारीख', 'expiry'], ['मुदत', 'expiry'], ['अंतिम तारीख', 'expiry'],
  // Supplier (optional)
  ['supplier', 'supplier'], ['vendor', 'supplier'], ['party', 'supplier'],
  ['party name', 'supplier'], ['supplier name', 'supplier'], ['distributor', 'supplier'],
  ['dealer', 'supplier'], ['सप्लायर', 'supplier'], ['पुरवठादार', 'supplier'],
  ['पार्टी', 'supplier'], ['विक्रेता', 'supplier'],
  // Reorder threshold (optional)
  ['reorder', 'reorderAt'], ['reorder at', 'reorderAt'], ['reorder level', 'reorderAt'],
  ['min', 'reorderAt'], ['min stock', 'reorderAt'], ['minimum', 'reorderAt'],
  ['low', 'reorderAt'], ['न्यूनतम', 'reorderAt'], ['किमान', 'reorderAt'],
]);

const UNIT_MAP = new Map([
  ['kg', 'kg'], ['kgs', 'kg'], ['kilo', 'kg'], ['kilos', 'kg'], ['kilogram', 'kg'], ['kilograms', 'kg'],
  ['किलो', 'kg'], ['किग्रा', 'kg'], ['किग्रा.', 'kg'], ['किलोग्राम', 'kg'], ['किलोग्रॅम', 'kg'],
  ['g', 'g'], ['gm', 'g'], ['gms', 'g'], ['gram', 'g'], ['grams', 'g'],
  ['ग्राम', 'g'], ['ग्रॅम', 'g'], ['ग्रा', 'g'],
  ['litre', 'litre'], ['litres', 'litre'], ['liter', 'litre'], ['liters', 'litre'],
  ['ltr', 'litre'], ['ltrs', 'litre'], ['lt', 'litre'], ['l', 'litre'],
  ['लीटर', 'litre'], ['लिटर', 'litre'], ['ली', 'litre'], ['लि', 'litre'],
  ['ml', 'ml'], ['mls', 'ml'], ['millilitre', 'ml'], ['millilitres', 'ml'],
  ['milliliter', 'ml'], ['milliliters', 'ml'], ['मिली', 'ml'],
  ['packet', 'packet'], ['packets', 'packet'], ['pkt', 'packet'], ['pkts', 'packet'],
  ['pack', 'packet'], ['packs', 'packet'], ['pouch', 'packet'],
  ['पैकेट', 'packet'], ['पाकीट', 'packet'], ['पॅकेट', 'packet'],
  ['piece', 'piece'], ['pieces', 'piece'], ['pc', 'piece'], ['pcs', 'piece'],
  ['no', 'piece'], ['nos', 'piece'], ['number', 'piece'], ['unit', 'piece'], ['units', 'piece'],
  ['each', 'piece'], ['ea', 'piece'], ['nag', 'piece'], ['नग', 'piece'], ['पीस', 'piece'],
  ['dozen', 'dozen'], ['dozens', 'dozen'], ['doz', 'dozen'], ['dz', 'dozen'],
  ['दर्जन', 'dozen'], ['डझन', 'dozen'],
]);

const MONTHS = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const MSG = {
  hi: {
    empty: 'फ़ाइल में कोई डेटा नहीं मिला।',
    tooMany: (n, limit) => `फ़ाइल में ${n} लाइनें हैं। एक बार में ज़्यादा से ज़्यादा ${limit} सामान ही डाल सकते हैं।`,
    missingCols: (cols) => `ज़रूरी कॉलम नहीं मिला: ${cols.map((c) => (c === 'name' ? 'सामान (Item)' : 'दाम (Price)')).join(', ')}।`,
    missingName: 'सामान का नाम खाली है।',
    badPrice: 'बेचने का दाम 0 से ज़्यादा होना चाहिए।',
    badStock: 'स्टॉक की संख्या सही नहीं है।',
    badCost: 'खरीद का दाम सही नहीं है।',
    badExpiry: 'एक्सपायरी तारीख समझ नहीं आई (जैसे 30/06/2027 या Mar 2027)।',
    badReorder: 'न्यूनतम स्टॉक की संख्या सही नहीं है।',
    unitBlank: (u) => `इकाई खाली थी, ${u} रखा गया`,
    unitUnknown: (raw, u) => `इकाई "${raw}" नहीं मिली, ${u} रखा गया`,
    merged: (rows) => `एक ही सामान की लाइनें जोड़ी गईं (${rows.join(', ')})`,
  },
  mr: {
    empty: 'फाईलमध्ये काहीही माहिती सापडली नाही.',
    tooMany: (n, limit) => `फाईलमध्ये ${n} ओळी आहेत. एका वेळी जास्तीत जास्त ${limit} मालच घेता येईल.`,
    missingCols: (cols) => `आवश्यक कॉलम सापडला नाही: ${cols.map((c) => (c === 'name' ? 'माल (Item)' : 'किंमत (Price)')).join(', ')}.`,
    missingName: 'मालाचे नाव रिकामे आहे.',
    badPrice: 'विक्री किंमत 0 पेक्षा जास्त हवी.',
    badStock: 'स्टॉकची संख्या बरोबर नाही.',
    badCost: 'खरेदी किंमत बरोबर नाही.',
    badExpiry: 'एक्सपायरी तारीख समजली नाही (उदा. 30/06/2027 किंवा Mar 2027).',
    badReorder: 'किमान स्टॉकची संख्या बरोबर नाही.',
    unitBlank: (u) => `एकक रिकामे होते, ${u} ठेवले`,
    unitUnknown: (raw, u) => `एकक "${raw}" ओळखले नाही, ${u} ठेवले`,
    merged: (rows) => `एकाच मालाच्या ओळी एकत्र केल्या (${rows.join(', ')})`,
  },
  en: {
    empty: 'No data found in this file.',
    tooMany: (n, limit) => `This file has ${n} rows. You can import up to ${limit} rows at a time.`,
    missingCols: (cols) => `Missing required column: ${cols.map((c) => (c === 'name' ? 'Item' : 'Price')).join(', ')}.`,
    missingName: 'Item name is empty.',
    badPrice: 'Selling price must be more than 0.',
    badStock: 'Stock must be 0 or more.',
    badCost: 'Buying price must be 0 or more.',
    badExpiry: 'Could not read expiry date (try 30/06/2027 or Mar 2027).',
    badReorder: 'Reorder level must be 0 or more.',
    unitBlank: (u) => `Unit blank, using ${u}`,
    unitUnknown: (raw, u) => `Unknown unit "${raw}", using ${u}`,
    merged: (rows) => `Merged duplicate rows (${rows.join(', ')})`,
  },
};

const toAsciiDigits = (s) => String(s).replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
const cleanText = (v) => String(v ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
const cleanHeader = (v) => cleanText(v).replace(/[₹():.,_-]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const latinOf = (name) => transliterate(name).toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
const pad2 = (n) => String(n).padStart(2, '0');
const isoDate = (y, m, d) => `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
const lastDayOfMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const expandYear = (y) => (y < 100 ? (y <= 79 ? 2000 + y : 1900 + y) : y);

function validDate(y, m, d) {
  if (y < 1900 || y > 2999 || m < 1 || m > 12 || d < 1) return false;
  return d <= lastDayOfMonth(y, m);
}

export function normalizeUnit(raw) {
  const s = cleanText(raw).toLowerCase().replace(/\.+$/g, '').replace(/\s+/g, '');
  if (!s) return null;
  const hit = UNIT_MAP.get(s) || null;
  return hit && L.UNITS.includes(hit) ? hit : null;
}

// Parse Excel serial numbers and Indian day-first text into YYYY-MM-DD.
// Never calls new Date() on text strings because slash dates get read month-first.
export function parseExpiry(raw) {
  if (raw == null || raw === '') return { value: null };
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return { error: 'bad_expiry' };
    return { value: isoDate(raw.getFullYear(), raw.getMonth() + 1, raw.getDate()) };
  }
  const serialFromNum = (n) => {
    const whole = Math.floor(n);
    // Excel serial 60 is the non-existent 29 Feb 1900.
    if (whole < 1 || whole === 60 || whole > 2958465) return { error: 'bad_expiry' };
    const base = whole < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
    const d = new Date(base + whole * 86_400_000);
    return { value: isoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()) };
  };
  if (typeof raw === 'number') return Number.isFinite(raw) ? serialFromNum(raw) : { error: 'bad_expiry' };

  const text = toAsciiDigits(cleanText(raw));
  if (!text) return { value: null };
  if (/^\d{5}$/.test(text)) return serialFromNum(Number(text));

  // YYYY-MM-DD (or YYYY/MM/DD, YYYY.MM.DD)
  let m = text.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return validDate(y, mo, d) ? { value: isoDate(y, mo, d) } : { error: 'bad_expiry' };
  }
  // DD/MM/YYYY, DD-MM-YYYY, DD.MM.YY (always day first)
  m = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) {
    const [d, mo, y] = [Number(m[1]), Number(m[2]), expandYear(Number(m[3]))];
    return validDate(y, mo, d) ? { value: isoDate(y, mo, d) } : { error: 'bad_expiry' };
  }
  // MM/YYYY (or MM-YYYY, MM.YY) -> last day of that month
  m = text.match(/^(\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) {
    const [mo, y] = [Number(m[1]), expandYear(Number(m[2]))];
    return mo >= 1 && mo <= 12 && y >= 1900 && y <= 2999
      ? { value: isoDate(y, mo, lastDayOfMonth(y, mo)) }
      : { error: 'bad_expiry' };
  }
  // YYYY-MM -> last day of that month
  m = text.match(/^(\d{4})[/.-](\d{1,2})$/);
  if (m) {
    const [y, mo] = [Number(m[1]), Number(m[2])];
    return mo >= 1 && mo <= 12 && y >= 1900 && y <= 2999
      ? { value: isoDate(y, mo, lastDayOfMonth(y, mo)) }
      : { error: 'bad_expiry' };
  }
  // Mar 2027, March-2027, Mar/27 -> last day of that month
  m = text.match(/^([a-z]+)\.?\s*[\s,/-]\s*(\d{2}|\d{4})$/i);
  if (m) {
    const mo = MONTHS[m[1].toLowerCase()];
    const y = expandYear(Number(m[2]));
    return mo && y >= 1900 && y <= 2999
      ? { value: isoDate(y, mo, lastDayOfMonth(y, mo)) }
      : { error: 'bad_expiry' };
  }
  // 30 Jun 2027, 30-Jun-27
  m = text.match(/^(\d{1,2})[\s/-]+([a-z]+)\.?(?:[\s,/-]+)(\d{2}|\d{4})$/i);
  if (m) {
    const [d, mo, y] = [Number(m[1]), MONTHS[m[2].toLowerCase()], expandYear(Number(m[3]))];
    return mo && validDate(y, mo, d) ? { value: isoDate(y, mo, d) } : { error: 'bad_expiry' };
  }
  return { error: 'bad_expiry' };
}

function parseNumber(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : Number.NaN;
  const cleaned = toAsciiDigits(cleanText(raw))
    .replace(/^₹\s*|^rs\.?\s*/i, '')
    .replace(/\/-\s*$/, '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned) return null;
  return /^-?\d+(?:\.\d+)?$/.test(cleaned) ? Number(cleaned) : Number.NaN;
}

// Same matching rule as "+ New item" in app.js, so Sugar and cheeni stay one item.
export function findMatchingItem(items, name, known = findCommonItem(name)) {
  const lower = name.toLowerCase();
  const latin = latinOf(name);
  return items.find((it) => (known && it.key === known.key)
    || [it.names?.hi, it.names?.mr, it.names?.en, it.names?.roman, ...(it.aliases || [])]
      .some((w) => w && (w === name || w.toLowerCase() === lower || (latin && w.toLowerCase() === latin)))) || null;
}

function mapHeaders(headerRow) {
  const cols = {};
  (headerRow || []).forEach((cell, index) => {
    const field = HEADER_MAP.get(cleanHeader(cell));
    if (field && cols[field] === undefined) cols[field] = index;
  });
  return cols;
}

const isBlankRow = (row) => !Array.isArray(row) || row.every((cell) => cell == null || String(cell).trim() === '');

function unitLabel(unit, lang) {
  return UNIT_LABEL[unit]?.[lang] || unit;
}

// Validate rows (array of arrays, row 0 = headers) against the current ledger state.
export function parseImportRows(rows, state, { lang = 'en' } = {}) {
  const m = MSG[lang] || MSG.en;
  if (!Array.isArray(rows) || rows.length === 0 || isBlankRow(rows[0])) {
    return { ready: [], problems: [{ row: 1, code: 'empty_file', reason: m.empty }] };
  }

  const nonEmpty = [];
  for (let i = 1; i < rows.length; i += 1) {
    if (!isBlankRow(rows[i])) nonEmpty.push({ rowNum: i + 1, cells: rows[i] });
  }
  if (nonEmpty.length > MAX_IMPORT_ROWS) {
    return { ready: [], problems: [{ row: 1, code: 'too_many_rows', reason: m.tooMany(nonEmpty.length, MAX_IMPORT_ROWS) }] };
  }

  const cols = mapHeaders(rows[0]);
  const missing = ['name', 'price'].filter((k) => cols[k] === undefined);
  if (missing.length) {
    return { ready: [], problems: [{ row: 1, code: 'missing_columns', reason: m.missingCols(missing) }] };
  }
  if (nonEmpty.length === 0) {
    return { ready: [], problems: [{ row: 1, code: 'empty_file', reason: m.empty }] };
  }

  const cell = (cells, field) => (cols[field] === undefined ? '' : cells[cols[field]]);
  const ready = [];
  const problems = [];
  const byKey = new Map();

  for (const { rowNum, cells } of nonEmpty) {
    const name = cleanText(cell(cells, 'name'));
    if (!name) {
      problems.push({ row: rowNum, code: 'missing_name', reason: m.missingName });
      continue;
    }

    const priceNum = parseNumber(cell(cells, 'price'));
    const price = priceNum != null && Number.isFinite(priceNum) ? Math.round(priceNum * 100) : 0;
    if (priceNum == null || !Number.isFinite(priceNum) || price <= 0) {
      problems.push({ row: rowNum, code: 'bad_price', reason: m.badPrice });
      continue;
    }

    const stockNum = parseNumber(cell(cells, 'stock'));
    if (stockNum != null && (!Number.isFinite(stockNum) || stockNum < 0)) {
      problems.push({ row: rowNum, code: 'bad_stock', reason: m.badStock });
      continue;
    }
    const stockQ = stockNum != null && stockNum > 0 ? Math.round(stockNum * L.Q) : null;

    const costNum = parseNumber(cell(cells, 'cost'));
    if (costNum != null && (!Number.isFinite(costNum) || costNum < 0)) {
      problems.push({ row: rowNum, code: 'bad_cost', reason: m.badCost });
      continue;
    }
    const costPerUnit = costNum != null ? Math.round(costNum * 100) : null;

    const exp = parseExpiry(cell(cells, 'expiry'));
    if (exp.error) {
      problems.push({ row: rowNum, code: 'bad_expiry', reason: m.badExpiry });
      continue;
    }

    const reorderNum = parseNumber(cell(cells, 'reorderAt'));
    if (reorderNum != null && (!Number.isFinite(reorderNum) || reorderNum < 0)) {
      problems.push({ row: rowNum, code: 'bad_reorder', reason: m.badReorder });
      continue;
    }

    const supplier = cleanText(cell(cells, 'supplier')) || null;
    const known = findCommonItem(name);
    const existing = findMatchingItem(state?.items || [], name, known);

    const rawUnit = cleanText(cell(cells, 'unit'));
    const parsedUnit = normalizeUnit(rawUnit);
    const notes = [];
    let unit = parsedUnit;
    let unitAssumed = false;
    if (!unit) {
      unit = existing?.unit || known?.unit || 'piece';
      unitAssumed = true;
      const shown = unitLabel(unit, lang);
      notes.push(rawUnit ? m.unitUnknown(rawUnit, shown) : m.unitBlank(shown));
    }

    const batch = stockQ ? { q: stockQ, costPerUnit, supplier, expiry: exp.value } : null;
    const latin = latinOf(name);
    const dedupKey = existing ? `id:${existing.id}` : known ? `key:${known.key}` : `name:${latin || name.toLowerCase()}`;
    const prev = byKey.get(dedupKey);

    if (prev) {
      prev.rows.push(rowNum);
      prev.price = price;
      if (reorderNum != null) prev.reorderAt = reorderNum;
      if (batch) {
        prev.stockBatches.push(batch);
        prev.stockQ += batch.q;
        if (batch.costPerUnit != null) prev.costPerUnit = batch.costPerUnit;
        if (batch.supplier) prev.supplier = batch.supplier;
        if (batch.expiry) prev.expiry = batch.expiry;
      }
      prev.merged = true;
      for (const n of notes) if (!prev.notes.includes(n)) prev.notes.push(n);
      continue;
    }

    const entry = {
      row: rowNum,
      rows: [rowNum],
      name,
      unit,
      unitAssumed,
      price,
      stockQ: stockQ || 0,
      costPerUnit,
      expiry: exp.value,
      supplier,
      reorderAt: reorderNum,
      stockBatches: batch ? [batch] : [],
      existingId: existing?.id || null,
      action: existing ? 'update' : 'add',
      key: known ? known.key : null,
      known,
      merged: false,
      notes,
    };
    byKey.set(dedupKey, entry);
    ready.push(entry);
  }

  for (const item of ready) {
    if (item.merged) item.notes.push(m.merged(item.rows));
  }
  return { ready, problems };
}

// Apply ready rows from parseImportRows() to state using ledger.js functions.
// Stock is grouped into one stock_in entry per (supplier, expiry) pair to save storage.
export function applyImport(state, ready, { now = new Date() } = {}) {
  let next = state;
  let added = 0;
  let updated = 0;
  let stockEntries = 0;
  const groups = new Map();

  for (let i = 0; i < ready.length; i += 1) {
    const row = ready[i];
    const known = row.known || findCommonItem(row.name);
    const existing = (row.existingId && L.findItem(next, row.existingId)) || findMatchingItem(next.items, row.name, known);
    let itemId;

    if (existing) {
      itemId = existing.id;
      if (row.price !== existing.price) next = L.setItemPrice(next, itemId, row.price).state;
      if (row.reorderAt != null && row.reorderAt !== existing.reorderAt) {
        next = { ...next, items: next.items.map((it) => (it.id === itemId ? { ...it, reorderAt: row.reorderAt } : it)) };
      }
      updated += 1;
    } else {
      const latin = latinOf(row.name);
      const res = L.addItem(next, {
        key: known ? known.key : latin.replace(/\s+/g, '_') || `item_${now.getTime()}_${i}`,
        names: known ? { ...known.names } : { hi: row.name, mr: row.name, en: row.name, roman: latin || row.name },
        aliases: [...new Set([...(known ? known.aliases : []), ...(latin ? [latin] : [])])],
        unit: L.UNITS.includes(row.unit) ? row.unit : 'piece',
        price: row.price,
        reorderAt: row.reorderAt ?? 0,
      });
      next = res.state;
      itemId = res.id;
      added += 1;
    }

    const batches = row.stockBatches || (row.stockQ > 0 ? [{ q: row.stockQ, costPerUnit: row.costPerUnit, supplier: row.supplier, expiry: row.expiry }] : []);
    for (const b of batches) {
      if (!(b.q > 0)) continue;
      const gKey = `${(b.supplier || '').toLowerCase()}\0${b.expiry || ''}`;
      let group = groups.get(gKey);
      if (!group) {
        group = { supplier: b.supplier || null, expiry: b.expiry || null, lines: new Map() };
        groups.set(gKey, group);
      }
      const lineCost = b.costPerUnit != null && b.costPerUnit > 0 ? L.lineAmount(b.q, b.costPerUnit) : null;
      const prev = group.lines.get(itemId);
      if (prev) {
        prev.q += b.q;
        if (prev.cost != null && lineCost != null) prev.cost += lineCost;
        else prev.cost = null;
      } else {
        group.lines.set(itemId, { itemId, q: b.q, cost: lineCost });
      }
    }
  }

  for (const group of groups.values()) {
    const rawLines = [...group.lines.values()];
    if (!rawLines.length) continue;
    const allCosted = rawLines.every((l) => l.cost != null);
    const totalCost = allCosted ? rawLines.reduce((sum, l) => sum + l.cost, 0) : null;
    // Keep per-line cost on multi-item deliveries so lastPurchase() stays accurate for each item.
    const lines = rawLines.map((l) => (rawLines.length > 1 && l.cost != null
      ? { itemId: l.itemId, q: l.q, cost: l.cost }
      : { itemId: l.itemId, q: l.q }));
    let draft = L.quoteStockIn(next, { lines, cost: totalCost });
    if (group.supplier) draft = { ...draft, supplier: group.supplier };
    if (group.expiry) draft = { ...draft, expiry: group.expiry };
    next = L.record(next, draft, { now, heard: '' }).state;
    stockEntries += 1;
  }

  return { state: next, added, updated, stockEntries };
}

// Small CSV template with a UTF-8 BOM so Excel opens Hindi and Marathi names cleanly.
export function buildTemplateCsv() {
  const lines = [
    'Item,Unit,Price,Stock,Cost,Expiry,Supplier,Reorder',
    'Sugar,kg,45,40,38,30/06/2027,Patil Traders,10',
    'तूर दाल,kg,140,15,125,12/05/2027,Sharma Traders,5',
    'Maggi,packet,14,40,12,Mar 2027,Gupta Agency,10',
  ];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

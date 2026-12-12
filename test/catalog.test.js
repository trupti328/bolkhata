import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMON_ITEMS, findCommonItem } from '../public/lib/catalog.js';
import { buildSampleState } from '../public/lib/seed.js';
import { parseUtterance } from '../public/lib/parser.js';
import { addItem } from '../public/lib/ledger.js';

test('a common item is found by any of its names, in any script', () => {
  for (const name of ['wheat', 'Wheat', 'gehu', 'गेहूँ', 'गेहूं', 'गहू']) assert.equal(findCommonItem(name)?.key, 'gehu', name);
  assert.equal(findCommonItem('kanda')?.key, 'pyaz');
  assert.equal(findCommonItem('zorblax'), null, 'unknown items are not guessed');
});

test('catalog items never clash with the sample shop or with each other', () => {
  const sample = new Set(buildSampleState(new Date()).items.map((i) => i.key));
  const keys = COMMON_ITEMS.map((i) => i.key);
  assert.deepEqual(keys.filter((k) => sample.has(k)), []);
  assert.equal(new Set(keys).size, keys.length);
});

test('once wheat is added from the catalog, every name for it is understood', () => {
  const known = findCommonItem('wheat');
  const { state, id } = addItem(buildSampleState(new Date()), { key: known.key, names: known.names, aliases: known.aliases, unit: 'kg', price: 3200 });
  for (const text of ['pachas kilo gehu aaya', '50 kg wheat arrived', 'पन्नास किलो गहू आला']) {
    const r = parseUtterance(text, state);
    assert.equal(r.intent, 'stock_in', text);
    assert.deepEqual(r.lines.map((l) => [l.itemId, l.q]), [[id, 50000]], text);
  }
});

// ---------- the big kirana dictionary ----------
import { readFileSync } from 'node:fs';
import { respond } from '../public/lib/dialog.js';
import { emptyState } from '../public/lib/ledger.js';
import { KNOWN_ITEMS } from '../public/lib/catalog.js';
import { tokenize, phoneticKey, hasDevanagari, transliterateWord } from '../public/lib/text.js';

const keyOf = (text) => tokenize(text).map((t) => t.key).join(' ');
const wordKey = (w) => phoneticKey(hasDevanagari(w) ? transliterateWord(w) : w);

// Every word list in parser.js (numbers, units, paid, udhaar, yes/no, particles...), read from
// its source so a new parser word is guarded without editing this test. Language-guessing
// lists are left out: a clash there changes a language guess, never an entry.
const LANGUAGE_LISTS = new Set(['ENGLISH', 'HINDI_GLUE', 'MARATHI', 'FUNCTION', 'BARE_FILLER']);
function parserWordKeys() {
  const src = readFileSync(new URL('../public/lib/parser.js', import.meta.url), 'utf8');
  const keys = new Map();
  for (const m of src.matchAll(/^const ([A-Z_]+) = (?:keySet|keyMap|new Set)\(([\s\S]*?)\);$/gm)) {
    if (LANGUAGE_LISTS.has(m[1])) continue;
    for (const s of m[2].matchAll(/'([^']+)'/g)) for (const w of s[1].split(' ')) if (w) keys.set(wordKey(w), m[1]);
  }
  return keys;
}

const namesOf = (it) => [it.names.hi, it.names.mr, it.names.en, it.names.roman, ...it.aliases];

test('the dictionary is a real kirana dictionary', () => {
  assert.ok(COMMON_ITEMS.length >= 350 && COMMON_ITEMS.length <= 450, `${COMMON_ITEMS.length} entries`);
  const units = new Set(['kg', 'g', 'litre', 'ml', 'packet', 'piece', 'dozen']);
  for (const it of COMMON_ITEMS) {
    assert.ok(units.has(it.unit), `${it.key}: unit ${it.unit}`);
    assert.ok(it.names.hi && it.names.mr && it.names.en, `${it.key}: names`);
  }
});

test('no alias is a word the parser already uses (numbers, paid, udhaar, stock-in, yes/no, particles...)', () => {
  const reserved = parserWordKeys();
  for (const w of ['do', 'pay', 'cash', 'kam', 'maal', 'aala', 'ek', 'ji', 'ne', 'sab', 'kg']) assert.ok(reserved.has(phoneticKey(w)), `sanity: ${w} is reserved`);
  const bad = [];
  for (const it of COMMON_ITEMS) {
    for (const name of namesOf(it)) {
      const key = keyOf(name);
      const parts = key.split(' ');
      // A single-word name is a word on its own; a phrase must not be one reserved word either.
      if (reserved.has(key)) bad.push(`${it.key}: "${name}" is ${reserved.get(key)}`);
      // Phrases may hold ordinary words ("good day", "all out") but never a number or a unit.
      if (parts.length > 1) for (const p of parts.filter((x) => x.length > 1)) if (/^[0-9.]+$/.test(p) ? false : ['NUMBERS', 'UNITS', 'MULTIPLIERS', 'FRACTIONS'].includes(reserved.get(p))) bad.push(`${it.key}: "${name}" has ${p}`);
    }
  }
  assert.deepEqual(bad, []);
  assert.ok(!COMMON_ITEMS.some((it) => it.aliases.some((a) => keyOf(a) === 'pav')), '"pav" means a quarter');
});

test('short aliases are at least 3 letters unless they are brand-safe', () => {
  const short = [];
  for (const it of COMMON_ITEMS) for (const a of it.aliases) if (!hasDevanagari(a) && a.replace(/[^a-z]/gi, '').length < 3 && !/\s/.test(a)) short.push(`${it.key}: ${a}`);
  assert.deepEqual(short, []);
});

test('two different items never share a name (in any script)', () => {
  // The sample shop's own "biscuit" keeps "parle" and "parle g"; in an empty khata the Parle-G
  // brand item (listed first) wins, and in the sample shop the shop's own item matches first.
  const allowed = new Set(['parle', 'parle g']);
  const owner = new Map();
  const clashes = [];
  for (const it of KNOWN_ITEMS) {
    for (const name of new Set(namesOf(it).map(keyOf))) {
      if (!name) continue;
      if (owner.has(name) && owner.get(name) !== it.key && !allowed.has(name)) clashes.push(`"${name}": ${owner.get(name)} and ${it.key}`);
      if (!owner.has(name)) owner.set(name, it.key);
    }
  }
  assert.deepEqual(clashes, []);
});

test('brands are their own items, not the generic one', () => {
  const cases = {
    colgate: 'colgate', Colgate: 'colgate', 'कोलगेट': 'colgate', colget: 'colgate', toothpaste: 'toothpaste',
    'surf excel': 'surf_excel', surf: 'surf_excel', 'सर्फ एक्सेल': 'surf_excel', detergent: 'detergent', nirma: 'nirma',
    'dairy milk': 'dairy_milk', 'डेरी मिल्क': 'dairy_milk', 'parle g': 'parle_g', parleji: 'parle_g', 'पारले जी': 'parle_g',
    kurkure: 'kurkure', 'top ramen': 'top_ramen', yippee: 'yippee', maggi: 'maggi', maggie: 'maggi', 'amul ghee': 'amul_ghee', ghee: 'ghee',
    pepsi: 'pepsi', 'thums up': 'thums_up', 'red label': 'red_label', 'wagh bakri': 'wagh_bakri', 'good knight': 'good_knight',
    'all out': 'all_out', 'hide and seek': 'hide_and_seek', '5 star': 'five_star', 'lux': 'lux_soap', 'हमाम': 'hamam', bun: 'bun',
  };
  for (const [name, key] of Object.entries(cases)) assert.equal(findCommonItem(name)?.key, key, name);
  assert.equal(findCommonItem('aala'), null);
  assert.equal(findCommonItem('colgate sunscreen'), null);
});

test('a new brand said in an empty khata asks for the price, never saves a wrong amount', () => {
  for (const say of [
    'Ramesh ne ek Colgate liya, 40 rupaye', 'Ramesh ne ek Dairy Milk liya, 40 rupaye', 'Ramesh ne ek Parle-G liya, 40 rupaye',
    'Ramesh ne ek Surf Excel liya, 40 rupaye', 'Ramesh ne ek Maggi liya, 40 rupaye', 'Ramesh ne ek Top Ramen liya, 40 rupaye',
    'Ramesh ne ek Good Day liya, 40 rupaye',
    'रमेश ने एक कोलगेट लिया 40 रुपये',
  ]) {
    const r = respond(emptyState(), null, say, { now: new Date(2026, 10, 28), lang: 'en' });
    assert.ok(r.pending, say);
    assert.ok(['ask', 'confirm'].includes(r.pending.kind), say);
    assert.equal(r.state.entries?.length ?? 0, 0, `${say}: nothing saved yet`);
    assert.match(String(r.say), /\S/, say);
    for (const l of r.pending.req.lines) assert.ok(l.amount == null || l.amount === 4000, `${say}: amount ${l.amount}`);
  }
});

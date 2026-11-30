import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMON_ITEMS, findCommonItem } from '../public/lib/catalog.js';
import { buildSampleState } from '../public/lib/seed.js';
import { parseUtterance } from '../public/lib/parser.js';
import { addItem } from '../public/lib/ledger.js';

test('a common item is found by any of its names, in any script', () => {
  for (const name of ['wheat', 'Wheat', 'gehu', 'गेहूँ', 'गेहूं', 'गहू']) assert.equal(findCommonItem(name)?.key, 'gehu', name);
  assert.equal(findCommonItem('kanda')?.key, 'pyaz');
  assert.equal(findCommonItem('kaju'), null, 'unknown items are not guessed');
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

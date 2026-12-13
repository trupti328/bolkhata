import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../public/lib/ledger.js';
import { buildSampleState, SAMPLE_ITEMS } from '../public/lib/seed.js';
import { respond } from '../public/lib/dialog.js';
import { stockView } from '../public/screen-views.js';
import {
  VOICE_STOCK_EXAMPLE,
  isUntouchedSample,
  shouldOnboard,
  hasSkipFlag,
  readSetupProgress,
  SETUP_LAST,
  addCustomerWithOpening,
  firstSaleExample,
} from '../public/lib/onboarding.js';

const NOW = new Date(2026, 11, 13, 12, 0, 0);

// ---------- Part C: old udhaar when adding a customer ----------

test('adding a customer with old udhaar records opening_balance without inflating today newUdhaar', () => {
  const empty = L.emptyState();
  const res = addCustomerWithOpening(empty, { name: 'Ramesh Patil', area: 'Market', phone: '9876543210', oldUdhaar: '450.50' }, { now: NOW });
  assert.equal(res.existing, false);
  assert.equal(L.balanceOf(res.state, res.id), 45050);
  assert.equal(L.totalUdhaar(res.state), 45050);
  assert.equal(L.dayStats(res.state, NOW).newUdhaar, 0);
  assert.equal(res.state.entries.length, 1);
  assert.equal(res.state.entries[0].type, 'opening_balance');

  // Blank or zero old udhaar adds no opening_balance entry.
  const noDebt = addCustomerWithOpening(res.state, { name: 'मीना जोशी', oldUdhaar: '' }, { now: NOW });
  assert.equal(noDebt.state.customers.length, 2);
  assert.equal(noDebt.state.entries.length, 1);
  assert.equal(L.balanceOf(noDebt.state, noDebt.id), 0);

  // Submitting the same customer again returns the existing record without doubling debt.
  const dup = addCustomerWithOpening(noDebt.state, { name: 'ramesh patil', oldUdhaar: '200' }, { now: NOW });
  assert.equal(dup.existing, true);
  assert.equal(L.balanceOf(dup.state, res.id), 45050);
});

// ---------- Part D: stock not counted ----------

test('items have no stock level until stock_in, stock_adjust or opening_stock exists', () => {
  let s = L.emptyState();
  const added = L.addItem(s, { key: 'kaju', names: { hi: 'काजू', mr: 'काजू', en: 'Cashew', roman: 'kaju' }, aliases: ['kaju', 'cashew'], unit: 'kg', price: 80000, reorderAt: 5 });
  s = added.state;
  const kajuId = added.id;

  assert.equal(L.stockLevels(s).has(kajuId), false);
  assert.equal(L.stockLevels(s).get(kajuId), undefined);
  assert.deepEqual(L.lowStock(s), []);
  assert.deepEqual(L.needsRecount(s), []);

  // Selling an uncounted item still leaves it uncounted with no lowStock or needsRecount alert.
  const sale = L.quoteSale(s, { lines: [{ itemId: kajuId, q: 2 * L.Q }], paid: 'all' });
  s = L.record(s, sale, { now: NOW }).state;
  assert.equal(L.stockLevels(s).has(kajuId), false);
  assert.deepEqual(L.lowStock(s), []);
  assert.deepEqual(L.needsRecount(s), []);

  // Laptop stock table shows the localized "not counted" label.
  assert.ok(stockView(s, 'hi', {}).includes('गिना नहीं'));
  assert.ok(stockView(s, 'mr', {}).includes('मोजले नाही'));
  assert.ok(stockView(s, 'en', {}).includes('not counted'));

  // Asking stock aloud says it has not been counted yet rather than printing NaN.
  for (const [lang, qText, expected] of [
    ['hi', 'काजू कितना बचा है?', 'गिना नहीं'],
    ['mr', 'काजू किती शिल्लक आहे?', 'मोजलेला नाही'],
    ['en', 'how much cashew is left?', 'counted'],
  ]) {
    const out = respond(s, null, qText, { lang, now: NOW });
    assert.ok(out.say.includes(expected), `${lang}: ${out.say}`);
    assert.ok(!out.say.includes('NaN'), `${lang}: ${out.say}`);
  }

  // Recording a shelf count after an uncounted sale lands on the exact counted amount (10 kg).
  const countDraft = L.quoteStockCount(s, { itemId: kajuId, counted: 10 * L.Q });
  const counted = L.record(s, countDraft, { now: NOW }).state;
  assert.equal(L.stockLevels(counted).get(kajuId), 10 * L.Q);

  // Selling past that recorded count now triggers needsRecount as before.
  const over = L.record(counted, L.quoteSale(counted, { lines: [{ itemId: kajuId, q: 12 * L.Q }], paid: 'all' }), { now: NOW }).state;
  assert.deepEqual(L.needsRecount(over).map((x) => [x.item.key, x.q]), [['kaju', -2 * L.Q]]);
});

test('sample shop keeps the exact same stock numbers and warnings', () => {
  const s = buildSampleState(NOW);
  const levels = L.stockLevels(s);
  assert.equal(levels.size, SAMPLE_ITEMS.length);
  for (const spec of SAMPLE_ITEMS) {
    const it = s.items.find((x) => x.key === spec.key);
    assert.equal(levels.get(it.id), spec.stock * L.Q, spec.key);
  }
  assert.deepEqual(L.lowStock(s).map((x) => x.item.key), ['atta', 'namak']);
  assert.deepEqual(L.needsRecount(s), []);
});

// ---------- Part B: onboarding eligibility and helpers ----------

test('shouldOnboard returns true only when not onboarded, no skip URL flag, and sample is untouched', () => {
  const sample = buildSampleState(NOW);
  assert.equal(isUntouchedSample(sample), true);
  assert.equal(shouldOnboard(sample, null), true);
  assert.equal(shouldOnboard(sample, ''), true);
  assert.equal(shouldOnboard({ ...sample, savedAt: NOW.toISOString() }, null), true);

  // Different seed date still counts as the untouched sample shop.
  const olderSample = buildSampleState(new Date(2026, 5, 1, 9, 0, 0));
  assert.equal(shouldOnboard(olderSample, null), true);

  // Already marked onboarded.
  assert.equal(shouldOnboard(sample, '1'), false);
  assert.equal(shouldOnboard(sample, true), false);

  // Empty khata or any real edit/entry disables onboarding.
  assert.equal(shouldOnboard(L.emptyState(), null), false);
  const withCustomer = L.addCustomer(sample, { name: 'Kiran Rao' }).state;
  assert.equal(shouldOnboard(withCustomer, null), false);
  const withPriceChange = L.setItemPrice(sample, sample.items[0].id, 9900).state;
  assert.equal(shouldOnboard(withPriceChange, null), false);
  const withReversed = L.reverse(sample, sample.entries.at(-1).id, { now: NOW }).state;
  assert.equal(shouldOnboard(withReversed, null), false);

  // URL flags ?demo, ?tour, ?screen skip onboarding; ?app does not.
  assert.equal(shouldOnboard(sample, null, '?demo=1'), false);
  assert.equal(shouldOnboard(sample, null, '?tour'), false);
  assert.equal(shouldOnboard(sample, null, '?screen'), false);
  assert.equal(shouldOnboard(sample, { onboarded: null, search: '?demo' }), false);
  assert.equal(shouldOnboard(sample, null, '?app'), true);
});

test('firstSaleExample reflects the first customer and item and voice stock example triggers dialog', () => {
  let s = L.emptyState();
  const c = addCustomerWithOpening(s, { name: 'प्रकाश', oldUdhaar: '300' }, { now: NOW });
  s = c.state;
  s = L.addItem(s, { key: 'cheeni', names: { hi: 'चीनी', mr: 'साखर', en: 'Sugar', roman: 'cheeni' }, aliases: ['cheeni', 'sugar'], unit: 'kg', price: 4500 }).state;

  const hi = firstSaleExample(s, 'hi', c.id);
  const mr = firstSaleExample(s, 'mr', c.id);
  const en = firstSaleExample(s, 'en', c.id);
  assert.ok(hi.includes('प्रकाश') && hi.includes('चीनी'));
  assert.ok(mr.includes('प्रकाश') && mr.includes('साखर'));
  assert.ok(en.includes('Prakash') && en.includes('Sugar'));

  // The Hindi example parses into a confirmable sale on that shop.
  const saleOut = respond(s, null, hi, { lang: 'hi', now: NOW });
  assert.equal(saleOut.pending?.kind, 'confirm');
  assert.equal(saleOut.pending?.draft?.type, 'sale');

  // The step-3 voice stock example is understood cleanly on an empty shop.
  const stockOut = respond(L.emptyState(), null, VOICE_STOCK_EXAMPLE, { lang: 'hi', now: NOW });
  assert.equal(stockOut.pending?.req?.intent, 'stock_in');
  assert.equal(stockOut.pending?.slot, 'new_item_price');
});

test('setup progress resumes only from a valid saved step, and skip flags are honoured', () => {
  assert.deepEqual(readSetupProgress(JSON.stringify({ step: 3, firstCustomerId: null })), { step: 3, firstCustomerId: null });
  assert.deepEqual(readSetupProgress(JSON.stringify({ step: 5, firstCustomerId: 'c1' })), { step: 5, firstCustomerId: 'c1' });
  assert.equal(readSetupProgress(null), null);
  assert.equal(readSetupProgress(''), null);
  assert.equal(readSetupProgress('not json'), null);
  // The last screen (the first sale) can be resumed; one past it cannot.
  assert.deepEqual(readSetupProgress(JSON.stringify({ step: SETUP_LAST, firstCustomerId: null })), { step: SETUP_LAST, firstCustomerId: null });
  assert.equal(readSetupProgress(JSON.stringify({ step: SETUP_LAST + 1 })), null);
  assert.equal(readSetupProgress(JSON.stringify({ step: -1 })), null);
  assert.equal(readSetupProgress(JSON.stringify({ step: 9 })), null);
  assert.equal(readSetupProgress(JSON.stringify({ step: '2' })), null);
  assert.equal(hasSkipFlag('?demo'), true);
  assert.equal(hasSkipFlag('?app&tour=1'), true);
  assert.equal(hasSkipFlag('?screen'), true);
  assert.equal(hasSkipFlag('?app'), false);
  assert.equal(hasSkipFlag(''), false);
});

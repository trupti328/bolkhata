import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Q, quoteSale, quotePayment, quoteStockIn, record, correct, reverse,
  balanceOf, stockLevels, lowStock, dayStats, totalUdhaar, topDebtors,
  visibleEntries, lastCorrectable, isReversed, lastPurchase, LedgerError,
} from '../public/lib/ledger.js';
import { buildSampleState } from '../public/lib/seed.js';

// A fixed afternoon, built from local time so the test passes in any timezone.
const NOW = new Date(2026, 10, 28, 15, 0, 0);
const later = (minutes) => new Date(NOW.getTime() + minutes * 60_000);

const shop = () => buildSampleState(NOW);
const customer = (state, name) => state.customers.find((c) => c.name === name).id;
const item = (state, key) => state.items.find((i) => i.key === key).id;
const stockOf = (state, key) => stockLevels(state).get(item(state, key)) / Q;
const rupees = (paise) => paise / 100;

test('sample shop starts with the balances the demo relies on', () => {
  const s = shop();
  assert.equal(rupees(balanceOf(s, customer(s, 'Ramesh Gupta'))), 120);
  assert.equal(rupees(balanceOf(s, customer(s, 'Ramesh Yadav'))), 500);
  assert.equal(rupees(balanceOf(s, customer(s, 'Sunita Deshmukh'))), 350);
  assert.equal(rupees(balanceOf(s, customer(s, 'Suresh Jain'))), 800);
  assert.equal(rupees(balanceOf(s, customer(s, 'Sunil Patil'))), 0);
  assert.equal(topDebtors(s)[0].customer.name, 'Suresh Jain');
});

test('sample shop stock: only atta and namak are running low', () => {
  const s = shop();
  assert.equal(stockOf(s, 'cheeni'), 40);
  assert.equal(stockOf(s, 'tel'), 12);
  assert.deepEqual(lowStock(s).map((l) => l.item.key).sort(), ['atta', 'namak']);
});

test("sample shop has today's sales, so the home screen is never empty", () => {
  const stats = dayStats(shop(), NOW);
  assert.equal(rupees(stats.sales), 562); // 180 cash + 295 Vikas + 87 Anil on udhaar
  assert.equal(rupees(stats.cash), 525); // 180 + 295 + Meena's 50 payment
  assert.equal(rupees(stats.newUdhaar), 87);
});

test('today still has entries when the shop is opened just after midnight', () => {
  const early = new Date(2026, 10, 28, 0, 5, 0);
  assert.equal(rupees(dayStats(buildSampleState(early), early).sales), 562);
});

test('Ramesh: 2 kg cheeni + 1 tel, 300 paid -> total 340, 40 udhaar', () => {
  const s = shop();
  const gupta = customer(s, 'Ramesh Gupta');
  const draft = quoteSale(s, {
    customerId: gupta,
    lines: [{ itemId: item(s, 'cheeni'), q: 2 * Q }, { itemId: item(s, 'tel'), q: 1 * Q }],
    paid: 30000,
  });
  assert.equal(rupees(draft.total), 340);
  assert.equal(rupees(draft.udhaar), 40);

  const after = record(s, draft, { now: later(1) }).state;
  assert.equal(rupees(balanceOf(after, gupta)), 160);
  assert.equal(stockOf(after, 'cheeni'), 38);
  assert.equal(stockOf(after, 'tel'), 11);
});

test('"pichla galat hai, teen kilo tha" reverses and replaces, history kept', () => {
  let s = shop();
  const gupta = customer(s, 'Ramesh Gupta');
  const lines = (kg) => [{ itemId: item(s, 'cheeni'), q: kg * Q }, { itemId: item(s, 'tel'), q: 1 * Q }];
  const first = record(s, quoteSale(s, { customerId: gupta, lines: lines(2), paid: 30000 }), { now: later(1) });
  s = first.state;

  const fixed = correct(s, first.entry.id, quoteSale(s, { customerId: gupta, lines: lines(3), paid: 30000 }), { now: later(2) });
  s = fixed.state;

  assert.equal(rupees(fixed.entry.total), 385);
  assert.equal(rupees(fixed.entry.udhaar), 85);
  assert.equal(fixed.entry.replaces, first.entry.id);
  assert.equal(rupees(balanceOf(s, gupta)), 205);
  assert.equal(stockOf(s, 'cheeni'), 37);
  assert.ok(isReversed(s, first.entry.id));
  // The old entry is still visible, marked reversed: nothing silently disappears.
  const shown = visibleEntries(s, { customerId: gupta });
  assert.equal(shown[0].entry.id, fixed.entry.id);
  assert.ok(shown.some((v) => v.entry.id === first.entry.id && v.reversed));
});

test('payment reduces udhaar', () => {
  const s = shop();
  const suresh = customer(s, 'Suresh Jain');
  const after = record(s, quotePayment(s, { customerId: suresh, amount: 50000 }), { now: later(1) }).state;
  assert.equal(rupees(balanceOf(after, suresh)), 300);
  assert.equal(rupees(dayStats(after, NOW).cash), 1025);
});

test('payment above what is owed is flagged as an advance', () => {
  const s = shop();
  const draft = quotePayment(s, { customerId: customer(s, 'Ramesh Gupta'), amount: 20000 });
  assert.equal(rupees(draft.advance), 80);
});

test('stock in: 20 kg cheeni arrives, selling price unchanged', () => {
  const s = shop();
  const draft = quoteStockIn(s, { lines: [{ itemId: item(s, 'cheeni'), q: 20 * Q }], cost: 80000 });
  const after = record(s, draft, { now: later(1) }).state;
  assert.equal(stockOf(after, 'cheeni'), 60);
  assert.equal(after.items.find((i) => i.key === 'cheeni').price, 4500);
});

test('"bees rupaye ki cheeni": quantity follows from the amount', () => {
  const s = shop();
  const draft = quoteSale(s, { lines: [{ itemId: item(s, 'cheeni'), amount: 2000 }], paid: 2000 });
  assert.equal(rupees(draft.total), 20);
  assert.equal(draft.lines[0].q, 444); // 0.444 kg at 45 a kg
});

test('quarter and half kilos stay exact: aadha kilo dal + paav kilo chai = 170', () => {
  const s = shop();
  const draft = quoteSale(s, {
    customerId: customer(s, 'Sunita Deshmukh'),
    lines: [{ itemId: item(s, 'dal'), q: 500 }, { itemId: item(s, 'chai'), q: 250 }],
    paid: 0,
  });
  assert.equal(rupees(draft.total), 170);
});

test('refuses what it must not guess', () => {
  const s = shop();
  const cheeni = [{ itemId: item(s, 'cheeni'), q: 1 * Q }];
  assert.throws(() => quoteSale(s, { lines: cheeni, paid: 0 }), (e) => e instanceof LedgerError && e.code === 'udhaar_needs_customer');
  assert.throws(() => quoteSale(s, { lines: cheeni, paid: 10000 }), (e) => e.code === 'paid_more_than_total');
  assert.throws(() => quoteSale(s, { lines: cheeni }), (e) => e.code === 'bad_paid');
  assert.throws(() => quoteSale(s, { lines: [], paid: 0 }), (e) => e.code === 'no_items');
});

test('an entry cannot be reversed twice', () => {
  const s = shop();
  const last = lastCorrectable(s);
  const once = reverse(s, last.id, { now: later(1) }).state;
  assert.throws(() => reverse(once, last.id), (e) => e.code === 'already_reversed');
});

test('total udhaar counts only money owed to the shop', () => {
  const s = shop();
  // 120 + 500 + 350 + 800 + Anil (214 + 87) + Meena (90 - 50) = 2111
  assert.equal(rupees(totalUdhaar(s)), 2111);
});

test('purchase price per unit comes from the last single-item delivery that had a cost', () => {
  const s0 = buildSampleState(new Date(2026, 10, 30, 12, 0, 0));
  const id = (key) => s0.items.find((i) => i.key === key).id;
  assert.equal(lastPurchase(s0, id('cheeni')).perUnit, 3900, 'sample: 30 kg for 1170 = 39 a kg');
  assert.equal(lastPurchase(s0, id('atta')), null, 'no delivery with a cost yet');
  // A newer delivery of two items with one total cannot be split, so the old price stays.
  let s = record(s0, quoteStockIn(s0, { lines: [{ itemId: id('cheeni'), q: 10 * Q }, { itemId: id('dal'), q: 5 * Q }], cost: 100000 })).state;
  assert.equal(lastPurchase(s, id('cheeni')).perUnit, 3900);
  // A newer single delivery replaces it; reversing that delivery brings the old price back.
  const res = record(s, quoteStockIn(s, { lines: [{ itemId: id('cheeni'), q: 20 * Q }], cost: 84000 }));
  assert.equal(lastPurchase(res.state, id('cheeni')).perUnit, 4200);
  assert.equal(lastPurchase(reverse(res.state, res.entry.id).state, id('cheeni')).perUnit, 3900);
});

// ---------- UPI kept on entries (finale: payment truth starts here) ----------

test('a UPI sale keeps via=upi; a cash sale carries no via', () => {
  const s = shop();
  const upi = quoteSale(s, { lines: [{ itemId: item(s, 'maggi'), q: 2 * Q }], paid: 'all', via: 'upi' });
  const cash = quoteSale(s, { lines: [{ itemId: item(s, 'maggi'), q: 2 * Q }], paid: 'all' });
  assert.equal(upi.via, 'upi');
  assert.equal(cash.via, undefined);
  const saved = record(s, upi, { now: NOW }).entry;
  assert.equal(saved.via, 'upi');
});

test('a UPI payment keeps via=upi', () => {
  const s = shop();
  const p = quotePayment(s, { customerId: customer(s, 'Sunita Deshmukh'), amount: 10000, via: 'upi' });
  assert.equal(record(s, p, { now: NOW }).entry.via, 'upi');
});

test('today splits cash from UPI', () => {
  let s = shop();
  const before = dayStats(s, NOW);
  s = record(s, quoteSale(s, { lines: [{ itemId: item(s, 'maggi'), q: 2 * Q }], paid: 'all', via: 'upi' }), { now: NOW }).state;
  s = record(s, quoteSale(s, { lines: [{ itemId: item(s, 'maggi'), q: 1 * Q }], paid: 'all' }), { now: NOW }).state;
  const after = dayStats(s, NOW);
  assert.equal(after.upi - (before.upi || 0), 2800);
  assert.equal(after.cash - before.cash, 1400);
});

// ---------- discount, split tender, returns ----------

import { quoteReturn, quoteSaleAt, upiOf } from '../public/lib/ledger.js';

test('a discount lowers the total; paid and udhaar come from the net total', () => {
  const s = shop();
  const sunita = customer(s, 'Sunita Deshmukh');
  const d = quoteSale(s, { customerId: sunita, lines: [{ itemId: item(s, 'cheeni'), q: 2 * Q }], paid: 3000, discount: 1000 });
  assert.deepEqual([d.subtotal, d.discount, d.total, d.paid, d.udhaar], [9000, 1000, 8000, 3000, 5000]);
  assert.equal(quoteSale(s, { lines: [{ itemId: item(s, 'cheeni'), q: Q }], paid: 'all', discount: 500 }).paid, 4000);
  assert.throws(() => quoteSale(s, { customerId: sunita, lines: [{ itemId: item(s, 'cheeni'), q: Q }], paid: 0, discount: 4501 }), /discount_too_big/);
  assert.throws(() => quoteSale(s, { customerId: sunita, lines: [{ itemId: item(s, 'cheeni'), q: Q }], paid: 4001, discount: 500 }), /paid_more_than_total/);
});

test('a split sale saves the UPI part; dayStats and upiOf use the same rule', () => {
  let s = shop();
  const before = dayStats(s, NOW);
  const d = quoteSale(s, { lines: [{ itemId: item(s, 'cheeni'), q: 2 * Q }], paid: 'all', upiPaid: 5000 });
  assert.deepEqual([d.via, d.upiPaid, d.paid], ['upi', 5000, 9000]);
  assert.equal(upiOf(d), 5000);
  assert.throws(() => quoteSale(s, { lines: [{ itemId: item(s, 'cheeni'), q: Q }], paid: 'all', upiPaid: 9000 }), /upi_more_than_paid/);
  s = record(s, d, { now: NOW }).state;
  const after = dayStats(s, NOW);
  assert.equal(after.upi - before.upi, 5000);
  assert.equal(after.cash - before.cash, 4000);
  assert.equal(upiOf({ type: 'sale', via: 'upi', paid: 700 }), 700);
  assert.equal(upiOf({ type: 'sale', paid: 700 }), 0);
});

test('a return adds stock back, lowers udhaar or hands cash, shows as its own number, and can be undone', () => {
  let s = shop();
  const sunita = customer(s, 'Sunita Deshmukh');
  const owed = balanceOf(s, sunita);
  const stock = stockOf(s, 'chawal');
  const d = quoteReturn(s, { customerId: sunita, lines: [{ itemId: item(s, 'chawal'), q: Q }], refund: 'udhaar' });
  assert.deepEqual([d.type, d.amount, d.refund], ['return', 6000, 'udhaar']);
  const r = record(s, d, { now: NOW });
  assert.equal(balanceOf(r.state, sunita), owed - 6000);
  assert.equal(stockOf(r.state, 'chawal'), stock + 1);
  const stats = dayStats(r.state, NOW);
  assert.equal(stats.returns, 6000);
  assert.equal(stats.sales, dayStats(s, NOW).sales, 'sales are not reduced');
  assert.equal(stats.cash, dayStats(s, NOW).cash, 'an udhaar refund moves no cash');
  assert.equal(lastCorrectable(r.state).id, r.entry.id);
  const undone = reverse(r.state, r.entry.id, { now: later(1) });
  assert.equal(balanceOf(undone.state, sunita), owed);
  assert.equal(stockOf(undone.state, 'chawal'), stock);
  // cash refund to a walk-in, at the rupees said
  const cash = quoteReturn(s, { lines: [{ itemId: item(s, 'tel'), q: Q }], amount: 20000 });
  assert.deepEqual([cash.refund, cash.amount, cash.value], ['cash', 20000, 25000]);
  assert.equal(dayStats(record(s, cash, { now: NOW }).state, NOW).cash, dayStats(s, NOW).cash - 20000);
  assert.throws(() => quoteReturn(s, { customerId: sunita, lines: [{ itemId: item(s, 'tel'), q: Q }] }), /refund_needed/);
  assert.throws(() => quoteReturn(s, { lines: [{ itemId: item(s, 'tel'), q: Q }], refund: 'udhaar' }), /udhaar_needs_customer/);
  // more than they owe is flagged as an advance, like a payment
  const big = quoteReturn(s, { customerId: sunita, lines: [{ itemId: item(s, 'chai'), q: 2 * Q }], refund: 'udhaar' });
  assert.equal(big.advance, big.amount - owed);
});

test('moving a missing split sale to udhaar keeps the discount and the cash part', () => {
  const s = shop();
  const sale = quoteSale(s, { customerId: customer(s, 'Sunita Deshmukh'), lines: [{ itemId: item(s, 'cheeni'), q: 2 * Q }], paid: 8000, discount: 1000, upiPaid: 5000 });
  const again = quoteSaleAt(sale, sale.paid - upiOf(sale));
  assert.deepEqual([again.discount, again.total, again.paid, again.udhaar, again.via], [1000, 8000, 3000, 5000, undefined]);
});

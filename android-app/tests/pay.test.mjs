// Payment alerts: reading them (pay/alerts.js), matching them with the khata
// (pay/reconcile.js), and the app's change that keeps "UPI" on saved entries.
//
// The alert texts below are written in the usual shapes of such alerts; they
// are not copied from real phones. Add real ones from a shop as they come.
//
//   npm test        (in bolkhata-android)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseAlert, moneyIn } from '../native-web/pay/alerts.js';
import { reconcile, customerFor, WINDOW_MS } from '../native-web/pay/reconcile.js';
import { applyChanges } from '../android-changes.mjs';
import { websiteDir } from '../site.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const raw = (title, text, extra = {}) => ({ key: `${title}|${text}`, package: 'com.example.pay', app: 'PayApp', title, text, at: 1_000_000, ...extra });

// ---------- reading alerts ----------

test('money in: amount and payer, in the usual shapes', () => {
  const cases = [
    [raw('Payment received', '₹120 received from SUNITA DESHMUKH'), 12000, 'Sunita Deshmukh'],
    [raw('Sunita Deshmukh paid you ₹120.00', ''), 12000, 'Sunita Deshmukh'],
    [raw('', 'Rs.250.00 credited to A/c XX1234 by VPA sunita@okicici on 10-12-26. UPI Ref 334455667788'), 25000, 'sunita@okicici'],
    [raw('', 'INR 1,250.50 credited to your account XX1234'), 125050, null],
    [raw('पेमेंट', 'आपको ₹38 प्राप्त हुए'), 3800, null],
    [raw('Received', 'Received Rs 90 from Ramesh Gupta via UPI'), 9000, 'Ramesh Gupta'],
  ];
  for (const [r, amount, payer] of cases) {
    const a = parseAlert(r);
    assert.ok(a, `should read: ${r.title} ${r.text}`);
    assert.equal(a.amount, amount, r.text);
    assert.equal(a.payer, payer, r.text);
  }
});

test('not money in: money out, requests, offers, no amount', () => {
  for (const r of [
    raw('', '₹500 debited from A/c XX1234 to VPA shop@ybl'),
    raw('', 'You paid ₹90 to Ramesh'),
    raw('', 'Payment request received from Ramesh for ₹200'),
    raw('', 'Get ₹100 cashback on your next payment received'),
    raw('Payment received', 'Tap to see details'),
    raw('', 'Your bill of ₹499 is due on 12 Dec'),
    raw('', 'Payment of ₹120 failed. Money will be received back'),
  ]) assert.equal(parseAlert(r), null, r.text);
});

test('the app\'s own test alert is read and marked as a test', () => {
  const a = parseAlert(raw('BolKhata test', '₹90 received from Test customer', { package: 'com.bolkhata.app' }));
  assert.equal(a.amount, 9000);
  assert.equal(a.test, true);
});

test('one alert posted twice counts once', () => {
  const a = raw('Payment received', '₹120 received from SUNITA DESHMUKH', { key: 'k1', at: 60_000 });
  const b = { ...a, key: 'k2', at: 61_000 }; // the app posted it again
  assert.equal(moneyIn([a, b, raw('', 'You paid ₹5 to X')]).length, 1);
});

// ---------- matching ----------

const T = Date.parse('2026-12-11T10:00:00Z');
const min = 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const customers = [
  { id: 'c1', name: 'Sunita Deshmukh', nameLocal: 'सुनीता देशमुख' },
  { id: 'c2', name: 'Ramesh Gupta', nameLocal: 'रमेश गुप्ता' },
  { id: 'c3', name: 'Ramesh Yadav', nameLocal: 'रमेश यादव' },
];
const sale = (id, paid, at, extra = {}) => ({ id, type: 'sale', customerId: null, total: paid, paid, udhaar: 0, at: iso(at), ...extra });
const pay = (id, customerId, amount, at, extra = {}) => ({ id, type: 'payment', customerId, amount, at: iso(at), ...extra });
const alert = (key, amount, at, payer = null) => ({ key, app: 'PayApp', amount, at, payer, text: '' });
const shop = (entries) => ({ customers, entries });

test('sale first, then the alert: matched', () => {
  const r = reconcile(shop([sale('e1', 9000, T)]), [alert('a1', 9000, T + min)], T + 2 * min);
  assert.deepEqual(r.alerts.map((x) => [x.entryId, x.status]), [['e1', 'matched']]);
  assert.equal(r.entries.get('e1').status, 'received');
});

test('alert first, then the sale said 3 minutes later: matched', () => {
  const r = reconcile(shop([sale('e1', 9000, T + 3 * min)]), [alert('a1', 9000, T)], T + 4 * min);
  assert.equal(r.alerts[0].entryId, 'e1');
});

test('more than 5 minutes apart: not matched', () => {
  const r = reconcile(shop([sale('e1', 9000, T)]), [alert('a1', 9000, T + 6 * min)], T + 12 * min);
  assert.deepEqual(r.alerts.map((x) => [x.entryId, x.status]), [[null, 'unclaimed']]);
  assert.equal(r.entries.has('e1'), false);
});

test('a new alert with no sale yet is "new" for 5 minutes, then "unclaimed"', () => {
  assert.equal(reconcile(shop([]), [alert('a1', 12000, T)], T + 2 * min).alerts[0].status, 'new');
  assert.equal(reconcile(shop([]), [alert('a1', 12000, T)], T + WINDOW_MS + 1).alerts[0].status, 'unclaimed');
});

test('two equal amounts: one alert each, oldest first', () => {
  const r = reconcile(shop([sale('e1', 5000, T), sale('e2', 5000, T + min)]), [alert('a1', 5000, T + 30_000), alert('a2', 5000, T + 90_000)], T + 3 * min);
  assert.deepEqual(r.alerts.map((x) => x.entryId), ['e1', 'e2']);
});

test('the payer\'s name decides between two equal amounts', () => {
  const entries = [pay('e1', 'c1', 12000, T), sale('e2', 12000, T + 30_000)];
  const r = reconcile(shop(entries), [alert('a1', 12000, T + 40_000, 'SUNITA DESHMUKH')], T + 2 * min);
  assert.equal(r.alerts[0].entryId, 'e1'); // Sunita's payment, though the walk-in sale is closer in time
});

test('an undone entry is not matched', () => {
  const entries = [sale('e1', 9000, T), { id: 'e2', type: 'reversal', reverses: 'e1', at: iso(T + min) }];
  assert.equal(reconcile(shop(entries), [alert('a1', 9000, T + min)], T + 2 * min).alerts[0].entryId, null);
});

test('said with UPI and no alert: waiting for 5 minutes, then missing', () => {
  const e = [sale('e1', 25000, T, { via: 'upi' })];
  assert.equal(reconcile(shop(e), [], T + 2 * min).entries.get('e1').status, 'waiting');
  assert.equal(reconcile(shop(e), [], T + 10 * min).entries.get('e1').status, 'missing');
  assert.equal(reconcile(shop([sale('e1', 25000, T)]), [], T + 10 * min).entries.has('e1'), false); // cash: nothing to check
});

test('an alert claimed 20 minutes later matches the payment said then', () => {
  const late = T + 20 * min;
  const entries = [pay('e1', 'c1', 12000, late + 20_000)];
  assert.equal(reconcile(shop(entries), [alert('a1', 12000, T)], late + min).alerts[0].entryId, null);
  assert.equal(reconcile(shop(entries), [{ ...alert('a1', 12000, T), claimedAt: late }], late + min).alerts[0].entryId, 'e1');
});

test('which customer a payer name points to', () => {
  const s = shop([]);
  assert.equal(customerFor(s, 'RAMESH GUPTA').id, 'c2');
  assert.equal(customerFor(s, 'Ramesh'), null); // two Rameshes
  assert.equal(customerFor(s, 'sunita@okicici').id, 'c1');
  assert.equal(customerFor(s, null), null);
});

// ---------- the app's changed copy of the website keeps "UPI" ----------

test('a sale or payment said with UPI is saved with via: upi; cash is not', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bk-pay-'));
  try {
    cpSync(websiteDir(), join(dir, 'public'), { recursive: true });
    await applyChanges(join(dir, 'public'), { readFile, writeFile });
    const base = pathToFileURL(join(dir, 'public')).href;
    const { respond } = await import(`${base}/lib/dialog.js`);
    const { buildSampleState } = await import(`${base}/lib/seed.js`);
    const now = new Date('2026-12-11T10:00:00');
    const say = (lines) => {
      let state = buildSampleState(now);
      let pending = null;
      for (const l of lines) ({ state, pending } = respond(state, pending, l, { now, lang: 'hi' }));
      return state.entries[state.entries.length - 1];
    };
    const upiSale = say(['2 kilo cheeni UPI se', 'haan']);
    assert.deepEqual([upiSale.type, upiSale.paid, upiSale.via], ['sale', 9000, 'upi']);
    const upiPay = say(['Sunita ne 120 rupaye UPI se diye', 'haan']);
    assert.deepEqual([upiPay.type, upiPay.amount, upiPay.via], ['payment', 12000, 'upi']);
    const cash = say(['2 kilo cheeni becha', 'haan']);
    assert.deepEqual([cash.type, cash.via], ['sale', undefined]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

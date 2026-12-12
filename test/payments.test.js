// Payment truth: parsers for bank SMS, payment alerts and soundbox lines, and the
// matcher. The message formats here are samples written for the tests; replace or
// add real ones copied from the trial shop's phone and mentors' phones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBankSms, parseBankMessages } from '../public/lib/sms.js';
import { parsePaymentAlert } from '../public/lib/alerts.js';
import { parseSoundbox } from '../public/lib/soundbox.js';
import { reconcile, WINDOW } from '../public/lib/reconcile.js';
import { Q, quoteSale, quotePayment, quoteArrival, quoteBankCheck, record, reverse } from '../public/lib/ledger.js';
import { buildSampleState } from '../public/lib/seed.js';

const NOW = new Date(2026, 11, 13, 15, 0, 0);
const at = (min) => new Date(NOW.getTime() + min * 60_000);
const shop = () => buildSampleState(NOW);
const cust = (s, name) => s.customers.find((c) => c.name === name).id;
const item = (s, key) => s.items.find((i) => i.key === key).id;

// ---------- parsers ----------

test('bank SMS: credits are read, debits ignored', () => {
  assert.deepEqual(parseBankSms('Rs.250.00 credited to A/c XX1234 on 13-12-26 by UPI Ref 634512345678. -SBI'),
    { amount: 25000, payer: null, ref: '634512345678' });
  const s = parseBankSms('Your a/c XX1234 is credited with INR 38.00 on 13-Dec-26 from VPA ramesh.gupta@okaxis (UPI Ref No 634500001111)');
  assert.equal(s.amount, 3800);
  assert.equal(s.payer, 'Ramesh Gupta');
  assert.equal(parseBankSms('INR 1,200.50 credited to your A/c via UPI from SUNITA DESHMUKH on 13-12-2026').amount, 120050);
  assert.equal(parseBankSms('Rs 500 debited from A/c XX1234 for UPI to grocer@ybl'), null);
  assert.equal(parseBankSms('Your OTP is 123456'), null);
});

test('bank SMS: several pasted together are split', () => {
  const batch = 'Rs.38.00 credited to A/c XX1234 UPI Ref 1111111111\nRs 500 debited from A/c XX1234\nINR 120 credited to A/c XX1234 from SUNITA';
  assert.deepEqual(parseBankMessages(batch).map((m) => m.amount), [3800, 12000]);
});

test('payment alerts: money in only, with the payer', () => {
  const a = parsePaymentAlert({ app: 'com.phonepe.app.business', title: 'Payment received', text: '₹120 received from Sunita Deshmukh' });
  assert.deepEqual(a, { amount: 12000, payer: 'Sunita Deshmukh', app: 'PhonePe', ref: null });
  assert.equal(parsePaymentAlert({ app: 'net.one97.paytm', title: 'Received ₹38', text: 'from RAMESH GUPTA via UPI' }).payer, 'Ramesh Gupta');
  assert.equal(parsePaymentAlert({ app: 'com.phonepe.app', title: 'Paid to Grocer', text: '₹500 paid to Sharma Traders' }), null);
  assert.equal(parsePaymentAlert({ app: 'com.whatsapp', title: 'Ramesh', text: 'kal aata hoon' }), null);
});

test('soundbox lines, Latin and Devanagari, digits and spoken numbers', () => {
  assert.deepEqual(parseSoundbox('PhonePe par 38 rupaye prapt hue'), { amount: 3800, app: 'PhonePe' });
  assert.deepEqual(parseSoundbox('Paytm par ₹120 received'), { amount: 12000, app: 'Paytm' });
  assert.deepEqual(parseSoundbox('पेटीएम पर 250 रुपए प्राप्त हुए'), { amount: 25000, app: 'Paytm' });
  assert.equal(parseSoundbox('PhonePe par teen sau rupaye prapt hue').amount, 30000);
  assert.equal(parseSoundbox('Ramesh ne 38 rupaye diye'), null, 'no app name: the shopkeeper talking, not a soundbox');
});

// ---------- matcher ----------

const upiSale = (s, key, n, customer, when) => record(s, quoteSale(s, { customerId: customer, lines: [{ itemId: item(s, key), q: n * Q }], paid: 'all', via: 'upi' }), { now: when });
const arrive = (s, amount, source, when, extra = {}) => record(s, quoteArrival({ amount, source, ...extra }), { now: when });

test('soundbox after the sale ticks it', () => {
  let s = shop();
  const sale = upiSale(s, 'maggi', 2, null, at(0)); s = sale.state;
  s = arrive(s, 2800, 'soundbox', at(1)).state;
  const r = reconcile(s);
  assert.equal(r.rows.get(sale.entry.id).status, 'confirmed');
  assert.equal(r.unmatched.length, 0);
});

test('soundbox before the sale (customer paid first) also ticks it', () => {
  let s = shop();
  s = arrive(s, 2800, 'soundbox', at(0)).state;
  const sale = upiSale(s, 'maggi', 2, null, at(3)); s = sale.state;
  assert.equal(reconcile(s).rows.get(sale.entry.id).status, 'confirmed');
});

test('outside 5 minutes it does not match', () => {
  let s = shop();
  const sale = upiSale(s, 'maggi', 2, null, at(0)); s = sale.state;
  s = arrive(s, 2800, 'soundbox', at(6)).state;
  const r = reconcile(s);
  assert.equal(r.rows.get(sale.entry.id).status, 'waiting');
  assert.equal(r.unmatched.length, 1);
});

test('two sources on one payment make it double; the same payment is never counted twice as money with no sale', () => {
  let s = shop();
  const sale = upiSale(s, 'tel', 1, cust(s, 'Sunita Deshmukh'), at(0)); s = sale.state;
  s = arrive(s, 25000, 'soundbox', at(0.5)).state;
  s = arrive(s, 25000, 'alert', at(0.6), { payer: 'Sunita Deshmukh' }).state;
  const r = reconcile(s);
  assert.equal(r.rows.get(sale.entry.id).status, 'double');
  assert.equal(r.unmatched.length, 0);
});

test('fake payment screen: no money, bank check -> missing', () => {
  let s = shop();
  const sale = upiSale(s, 'tel', 1, cust(s, 'Sunita Deshmukh'), at(0)); s = sale.state;
  assert.equal(reconcile(s).rows.get(sale.entry.id).status, 'waiting');
  s = record(s, quoteBankCheck(), { now: at(2) }).state;
  const r = reconcile(s);
  assert.equal(r.rows.get(sale.entry.id).status, 'missing');
  assert.equal(r.totals.missingAmount, 25000);
});

test('two equal amounts: oldest first, flagged as shared', () => {
  let s = shop();
  const first = upiSale(s, 'biscuit', 5, null, at(0)); s = first.state;
  const second = upiSale(s, 'biscuit', 5, null, at(1)); s = second.state;
  s = arrive(s, 5000, 'soundbox', at(2)).state;
  const r = reconcile(s);
  assert.equal(r.rows.get(first.entry.id).status, 'confirmed');
  assert.equal(r.rows.get(first.entry.id).shared, 2);
  assert.equal(r.rows.get(second.entry.id).status, 'waiting');
});

test('a payer name picks the right customer over the oldest', () => {
  let s = shop();
  const ramesh = upiSale(s, 'biscuit', 5, cust(s, 'Ramesh Gupta'), at(0)); s = ramesh.state;
  const sunita = upiSale(s, 'biscuit', 5, cust(s, 'Sunita Deshmukh'), at(1)); s = sunita.state;
  s = arrive(s, 5000, 'alert', at(2), { payer: 'Sunita Deshmukh' }).state;
  const r = reconcile(s);
  assert.equal(r.rows.get(sunita.entry.id).status, 'confirmed');
  assert.equal(r.rows.get(ramesh.entry.id).status, 'waiting');
});

test('money with no sale is listed once', () => {
  let s = shop();
  s = arrive(s, 12000, 'soundbox', at(0)).state;
  s = arrive(s, 12000, 'alert', at(0.2), { payer: 'Suresh Jain' }).state;
  const r = reconcile(s);
  assert.equal(r.unmatched.length, 1);
  assert.deepEqual(r.unmatched[0].sources, ['soundbox', 'alert']);
  assert.equal(r.unmatched[0].payer, 'Suresh Jain');
});

test('bank SMS matches the same day, and a repeated SMS (same ref) counts once', () => {
  let s = shop();
  const sale = upiSale(s, 'maggi', 2, null, at(0)); s = sale.state;
  s = arrive(s, 2800, 'sms', at(90), { ref: '999' }).state;
  s = arrive(s, 2800, 'sms', at(91), { ref: '999' }).state;
  const r = reconcile(s);
  assert.equal(r.rows.get(sale.entry.id).status, 'confirmed');
  assert.equal(r.unmatched.length, 0);
});

test('undoing a sale removes it from the check; undoing an arrival puts the sale back to waiting', () => {
  let s = shop();
  const sale = upiSale(s, 'maggi', 2, null, at(0)); s = sale.state;
  const got = arrive(s, 2800, 'soundbox', at(1)); s = got.state;
  assert.equal(reconcile(s).rows.get(sale.entry.id).status, 'confirmed');
  s = reverse(s, got.entry.id, { now: at(2) }).state;
  assert.equal(reconcile(s).rows.get(sale.entry.id).status, 'waiting');
  s = reverse(s, sale.entry.id, { now: at(3) }).state;
  assert.equal(reconcile(s).rows.has(sale.entry.id), false);
});

test('a UPI payment against udhaar is checked too; cash is never expected', () => {
  let s = shop();
  const pay = record(s, quotePayment(s, { customerId: cust(s, 'Suresh Jain'), amount: 50000, via: 'upi' }), { now: at(0) }); s = pay.state;
  s = record(s, quoteSale(s, { lines: [{ itemId: item(s, 'maggi'), q: Q }], paid: 'all' }), { now: at(0) }).state;
  const r = reconcile(s);
  assert.equal(r.rows.size, 1);
  assert.equal(r.rows.get(pay.entry.id).status, 'waiting');
  assert.ok(WINDOW > 0);
});

test("the shop's own UPI ID is never taken as the payer", () => {
  assert.equal(parseBankSms('Rs 120 credited to VPA kiranastore@ybl from SUNITA DESHMUKH. UPI Ref 1234567').payer, 'Sunita Deshmukh');
});

// ---------- actions (payments.js) ----------
import { addArrival, bankCheck, moveToUdhaar } from '../public/lib/payments.js';
import { balanceOf, findEntry } from '../public/lib/ledger.js';

test('addArrival says which sale it confirmed, or none', () => {
  let s = shop();
  const sale = upiSale(s, 'maggi', 2, cust(s, 'Ramesh Gupta'), at(0)); s = sale.state;
  const hit = addArrival(s, { amount: 2800, source: 'soundbox' }, { now: at(1) });
  assert.deepEqual(hit.matched, { entryId: sale.entry.id, customerId: cust(s, 'Ramesh Gupta'), amount: 2800, status: 'confirmed' });
  const miss = addArrival(hit.state, { amount: 12000, source: 'soundbox' }, { now: at(2) });
  assert.equal(miss.matched, null);
});

test('the stage story: fake screen -> bank check -> missing -> udhaar', () => {
  let s = shop();
  const sunita = cust(s, 'Sunita Deshmukh');
  const owedBefore = balanceOf(s, sunita);
  const sale = upiSale(s, 'tel', 1, sunita, at(0)); s = sale.state;
  // the bank SMS show only another payment, not Sunita's 250
  const checked = bankCheck(s, 'Rs.38.00 credited to A/c XX1234 by UPI Ref 1111111', { now: at(2) });
  assert.deepEqual(checked.missing, [{ entryId: sale.entry.id, customerId: sunita, amount: 25000 }]);
  const moved = moveToUdhaar(checked.state, sale.entry.id, { now: at(3) });
  assert.equal(balanceOf(moved.state, sunita) - owedBefore, 25000);
  assert.equal(findEntry(moved.state, moved.entry.id).via, undefined);
  assert.equal(reconcile(moved.state).rows.has(sale.entry.id), false, 'the replaced sale is no longer checked');
});

test('a bank check with nothing missing reports nothing; a second check does not repeat old misses', () => {
  let s = shop();
  const sale = upiSale(s, 'maggi', 2, null, at(0)); s = sale.state;
  const first = bankCheck(s, '', { now: at(2) });
  assert.equal(first.missing.length, 1);
  assert.equal(bankCheck(first.state, '', { now: at(3) }).missing.length, 0);
});

test('a missing walk-in sale cannot become udhaar without a name', () => {
  let s = shop();
  const sale = upiSale(s, 'maggi', 2, null, at(0)); s = sale.state;
  s = bankCheck(s, '', { now: at(2) }).state;
  assert.throws(() => moveToUdhaar(s, sale.entry.id), /needs_customer/);
});

test('a missing UPI payment is reversed, so the udhaar comes back', () => {
  let s = shop();
  const suresh = cust(s, 'Suresh Jain');
  const owed = balanceOf(s, suresh);
  const pay = record(s, quotePayment(s, { customerId: suresh, amount: 50000, via: 'upi' }), { now: at(0) }); s = pay.state;
  s = bankCheck(s, '', { now: at(2) }).state;
  s = moveToUdhaar(s, pay.entry.id, { now: at(3) }).state;
  assert.equal(balanceOf(s, suresh), owed);
});

test('a split sale expects only its UPI part; the cash part is never chased', () => {
  let s = shop();
  const sale = record(s, quoteSale(s, { customerId: cust(s, 'Ramesh Gupta'), lines: [{ itemId: item(s, 'cheeni'), q: 2 * Q }], paid: 'all', upiPaid: 5000 }), { now: at(0) });
  s = sale.state;
  assert.equal(reconcile(s).rows.get(sale.entry.id).amount, 5000);
  s = record(s, quoteArrival({ amount: 5000, source: 'soundbox' }), { now: at(1) }).state;
  assert.equal(reconcile(s).rows.get(sale.entry.id).status, 'confirmed');
  assert.equal(reconcile(s).totals.verifiedAmount, 5000);
});

test('a missing split sale moves to udhaar for the UPI part only', () => {
  let s = shop();
  const ramesh = cust(s, 'Ramesh Gupta');
  const owed = balanceOf(s, ramesh);
  const sale = record(s, quoteSale(s, { customerId: ramesh, lines: [{ itemId: item(s, 'cheeni'), q: 2 * Q }], paid: 'all', upiPaid: 5000 }), { now: at(0) });
  s = bankCheck(sale.state, '', { now: at(10) }).state;
  s = moveToUdhaar(s, sale.entry.id, { now: at(11) }).state;
  assert.equal(balanceOf(s, ramesh) - owed, 5000);
  assert.equal(s.entries.at(-1).paid, 4000);
});

test('money with no waiting sale is read out with the payer name when the alert has one', async () => {
  const { replies } = await import('../public/lib/replies.js');
  const a = parsePaymentAlert({ app: 'com.phonepe.app', title: 'Received ₹1 from Anish Kumar', text: 'Money added to your bank account' });
  assert.equal(replies('hi').paymentNoSale('1', a.payer), 'Anish Kumar से 1 रुपये आए।');
  assert.equal(replies('mr').paymentNoSale('1', a.payer), 'Anish Kumar कडून 1 रुपये आले.');
  assert.equal(replies('en').paymentNoSale('1', a.payer), '₹1 came in from Anish Kumar.');
  assert.equal(replies('hi').paymentNoSale('120', null), '120 रुपये आए।');
});

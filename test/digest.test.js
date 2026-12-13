import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../public/lib/ledger.js';
import { buildDigest, findAlerts, overpayLevel, periods, dayKey, usualWeekday, RULES } from '../public/lib/digest.js';
import { runNightly, daysToRun, untold, markTold, emptyNightly } from '../public/lib/nightly.js';

const R = 100; // paise per rupee
const at = (d, h = 11, m = 0) => new Date(2026, 11, d, h, m); // December 2026, phone time
const NIGHT = at(13, 21); // Sunday 13 Dec, 9 pm

function shop() {
  let s = L.emptyState();
  const item = (o) => { const r = L.addItem(s, o); s = r.state; return r.id; };
  const person = (name) => { const r = L.addCustomer(s, { name }); s = r.state; return r.id; };
  const ids = {
    rice: item({ key: 'rice', names: { en: 'Rice' }, unit: 'kg', price: 50 * R }),
    soap: item({ key: 'soap', names: { en: 'Soap' }, unit: 'piece', price: 35 * R }),
    sugar: item({ key: 'sugar', names: { en: 'Sugar' }, unit: 'kg', price: 45 * R }),
    sunita: person('Sunita Deshmukh'),
    ramesh: person('Ramesh Patil'),
  };
  return { get s() { return s; }, set s(v) { s = v; }, ids };
}
const put = (k, quote, when) => { k.s = L.record(k.s, quote(k.s), { now: when }).state; return k.s.entries[k.s.entries.length - 1]; };
const sale = (k, when, o) => put(k, (s) => L.quoteSale(s, o), when);
const kinds = (alerts) => alerts.map((a) => a.kind);

test('the user\'s example: owed ₹100, paid ₹1000 is a loud alert with the extra zero spotted', () => {
  const k = shop();
  sale(k, at(13, 10), { customerId: k.ids.sunita, lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 0 }); // ₹100 udhaar
  put(k, (s) => L.quotePayment(s, { customerId: k.ids.sunita, amount: 1000 * R }), at(13, 18));
  const [a] = findAlerts(k.s, { day: at(13), now: NIGHT });
  assert.equal(a.kind, 'overpaid');
  assert.equal(a.level, 'high');
  assert.equal(a.owed, 100 * R);
  assert.equal(a.extra, 900 * R);
  assert.equal(a.slip, true);
});

test('overpayLevel: exact or small advances stay quiet, big ones and "nothing owed" do not', () => {
  assert.equal(overpayLevel(100 * R, 100 * R), null); // paid exactly
  assert.equal(overpayLevel(500 * R, 490 * R), null); // rounded up by ₹10
  assert.equal(overpayLevel(1000 * R, 100 * R), 'high'); // extra zero
  assert.equal(overpayLevel(400 * R, 100 * R), 'high'); // 4× owed, ₹300 extra
  assert.equal(overpayLevel(900 * R, 600 * R), 'warn'); // ₹300 advance
  assert.equal(overpayLevel(500 * R, 0), 'warn'); // paid with nothing owed
  assert.equal(overpayLevel(20 * R, 0), 'info');
});

test('a ₹1000 UPI for a ₹100 UPI bill is "more than the bill", not "money with no bill" plus "bill with no money"', () => {
  const k = shop();
  const bill = sale(k, at(13, 10, 0), { customerId: k.ids.sunita, lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 'all', via: 'upi' });
  put(k, () => L.quoteArrival({ amount: 1000 * R, source: 'alert', payer: 'Sunita D' }), at(13, 10, 2));
  const alerts = findAlerts(k.s, { day: at(13), now: NIGHT });
  assert.deepEqual(kinds(alerts), ['upi_more']);
  assert.equal(alerts[0].entryId, bill.id);
  assert.equal(alerts[0].diff, 900 * R);
  assert.equal(alerts[0].slip, true);
});

test('a short UPI (₹50 for ₹500) is caught; a bill paid in two parts is not', () => {
  const k = shop();
  sale(k, at(13, 10), { customerId: k.ids.sunita, lines: [{ itemId: k.ids.rice, q: 10_000 }], paid: 'all', via: 'upi' }); // ₹500
  put(k, () => L.quoteArrival({ amount: 50 * R, source: 'alert', payer: 'Sunita' }), at(13, 10, 1));
  assert.deepEqual(kinds(findAlerts(k.s, { day: at(13), now: NIGHT })), ['upi_less']);

  const two = shop();
  sale(two, at(13, 10), { customerId: two.ids.sunita, lines: [{ itemId: two.ids.rice, q: 2000 }], paid: 'all', via: 'upi' }); // ₹100
  put(two, () => L.quoteArrival({ amount: 50 * R, source: 'alert', payer: 'Sunita' }), at(13, 10, 1));
  put(two, () => L.quoteArrival({ amount: 50 * R, source: 'alert', payer: 'Sunita' }), at(13, 10, 2));
  assert.ok(!kinds(findAlerts(two.s, { day: at(13), now: NIGHT })).some((k2) => k2 === 'upi_less' || k2 === 'upi_more'));
});

test('two open bills a wrong UPI could belong to: no guessing', () => {
  const k = shop();
  sale(k, at(13, 10, 0), { lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 'all', via: 'upi' });
  sale(k, at(13, 10, 1), { lines: [{ itemId: k.ids.soap, q: 2000 }], paid: 'all', via: 'upi' });
  put(k, () => L.quoteArrival({ amount: 1000 * R, source: 'soundbox' }), at(13, 10, 2));
  const got = kinds(findAlerts(k.s, { day: at(13), now: NIGHT }));
  assert.ok(!got.includes('upi_more'));
  assert.ok(got.includes('upi_unknown'));
});

test('a UPI bill with no money: "missing" after a bank check, "waiting" only on a phone that hears UPI', () => {
  const k = shop();
  sale(k, at(13, 10), { customerId: k.ids.ramesh, lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 'all', via: 'upi' });
  assert.deepEqual(kinds(findAlerts(k.s, { day: at(13), now: NIGHT })), []); // no alerts set up: nothing to compare with
  put(k, () => L.quoteArrival({ amount: 35 * R, source: 'alert', payer: 'Meena' }), at(12, 9)); // hears UPI since yesterday
  assert.ok(kinds(findAlerts(k.s, { day: at(13), now: NIGHT })).includes('upi_waiting'));
  assert.ok(!kinds(findAlerts(k.s, { day: at(13), now: at(13, 10, 10) })).includes('upi_waiting')); // 10 minutes is not late
  put(k, () => L.quoteBankCheck(), at(13, 20));
  const miss = findAlerts(k.s, { day: at(13), now: NIGHT }).find((a) => a.kind === 'upi_missing');
  assert.equal(miss.level, 'high');
});

test('the same person paying the same amount twice within minutes; one payment told by two sources is not that', () => {
  const k = shop();
  put(k, () => L.quoteArrival({ amount: 500 * R, source: 'alert', payer: 'Sunita', ref: '111111' }), at(13, 10, 0));
  put(k, () => L.quoteArrival({ amount: 500 * R, source: 'alert', payer: 'Sunita', ref: '222222' }), at(13, 10, 3));
  const twice = findAlerts(k.s, { day: at(13), now: NIGHT }).find((a) => a.kind === 'upi_twice');
  assert.equal(twice.minutes, 3);

  const one = shop();
  put(one, () => L.quoteArrival({ amount: 500 * R, source: 'alert', payer: 'Sunita', ref: '111111' }), at(13, 10, 0));
  put(one, () => L.quoteArrival({ amount: 500 * R, source: 'sms', payer: 'Sunita', ref: '111111' }), at(13, 10, 1));
  assert.ok(!kinds(findAlerts(one.s, { day: at(13), now: NIGHT })).includes('upi_twice'));
});

test('a ₹2000 note for a ₹100 bill is flagged so the drawer can be checked', () => {
  const k = shop();
  sale(k, at(13, 12), { lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 'all', tendered: 2000 * R });
  const [a] = findAlerts(k.s, { day: at(13), now: NIGHT });
  assert.equal(a.kind, 'big_change');
  assert.equal(a.change, 1900 * R);
});

test('a bill far above the usual bill (a misheard number) and a rate far from the price', () => {
  const k = shop();
  for (let d = 1; d <= 12; d += 1) sale(k, at(d), { lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 'all' }); // ₹100 bills
  sale(k, at(13, 9), { lines: [{ itemId: k.ids.rice, q: 300_000 }], paid: 'all' }); // 300 kg: ₹15,000
  sale(k, at(13, 10), { lines: [{ itemId: k.ids.soap, q: 3000, amount: 350 * R }], paid: 'all' }); // "teen sabun 350 mein"
  const got = findAlerts(k.s, { day: at(13), now: NIGHT });
  assert.equal(got.find((a) => a.kind === 'big_bill').usualBill, 100 * R);
  const rate = got.find((a) => a.kind === 'odd_rate');
  assert.equal(rate.itemId, k.ids.soap);
  assert.ok(rate.off >= 200);
});

test('a big discount, an udhaar limit crossed, a cash refund', () => {
  const k = shop();
  put(k, (s) => L.quoteLimit(s, { customerId: k.ids.ramesh, amount: 150 * R }), at(12));
  sale(k, at(13, 9), { customerId: k.ids.ramesh, lines: [{ itemId: k.ids.rice, q: 4000 }], paid: 0, discount: 50 * R }); // ₹200 − ₹50
  put(k, (s) => L.quoteReturn(s, { lines: [{ itemId: k.ids.rice, q: 5000 }], refund: 'cash' }), at(13, 12)); // ₹250 back in cash
  const got = kinds(findAlerts(k.s, { day: at(13), now: NIGHT }));
  for (const kind of ['big_discount', 'cash_refund']) assert.ok(got.includes(kind), kind);
  assert.ok(!got.includes('over_limit')); // ₹150 owed is at the limit, not over it
  sale(k, at(13, 13), { customerId: k.ids.ramesh, lines: [{ itemId: k.ids.soap, q: 1000 }], paid: 0 });
  assert.ok(kinds(findAlerts(k.s, { day: at(13), now: NIGHT })).includes('over_limit'));
});

test('money undone with nothing in its place is added up; a correction is not', () => {
  const k = shop();
  const a = sale(k, at(13, 10), { lines: [{ itemId: k.ids.rice, q: 10_000 }], paid: 'all' }); // ₹500 cash
  const b = sale(k, at(13, 11), { lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 'all' });
  k.s = L.reverse(k.s, a.id, { now: at(13, 10, 30) }).state; // undone, nothing new
  k.s = L.correct(k.s, b.id, L.quoteSale(k.s, { lines: [{ itemId: k.ids.rice, q: 3000 }], paid: 'all' }), { now: at(13, 11, 1) }).state;
  const undone = findAlerts(k.s, { day: at(13), now: NIGHT }).find((x) => x.kind === 'undone');
  assert.equal(undone.count, 1);
  assert.equal(undone.amount, 500 * R);
  assert.equal(undone.level, 'warn');
});

test('the supplier charging 25% more per unit, and a 3 am sale', () => {
  const k = shop();
  put(k, (s) => L.quoteStockIn(s, { lines: [{ itemId: k.ids.sugar, q: 50_000 }], cost: 2000 * R }), at(5)); // ₹40/kg
  put(k, (s) => L.quoteStockIn(s, { lines: [{ itemId: k.ids.sugar, q: 50_000 }], cost: 2600 * R }), at(13, 8)); // ₹52/kg
  sale(k, at(13, 3), { lines: [{ itemId: k.ids.rice, q: 1000 }], paid: 'all' });
  const got = findAlerts(k.s, { day: at(13), now: NIGHT });
  const cost = got.find((a) => a.kind === 'cost_jump');
  assert.equal(cost.before, 40 * R);
  assert.equal(cost.up, 30);
  assert.equal(got.find((a) => a.kind === 'late_entry').count, 1);
});

test('udhaar is flagged on the day it turns 30 days old, once', () => {
  const k = shop();
  sale(k, new Date(2026, 10, 13, 10), { customerId: k.ids.sunita, lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 0 }); // 13 Nov
  assert.ok(kinds(findAlerts(k.s, { day: at(13), now: NIGHT })).includes('old_udhaar'));
  assert.ok(!kinds(findAlerts(k.s, { day: at(14), now: at(14, 21) })).includes('old_udhaar'));
});

test('comparisons: yesterday, the same weekday last week, 7 days, month and year so far', () => {
  const k = shop();
  sale(k, at(12), { lines: [{ itemId: k.ids.rice, q: 4000 }], paid: 'all' }); // ₹200 yesterday
  sale(k, at(6), { lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 'all' }); // ₹100 last Sunday
  sale(k, at(13), { lines: [{ itemId: k.ids.rice, q: 6000 }], paid: 'all' }); // ₹300 today
  sale(k, new Date(2026, 10, 10), { lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 'all' }); // ₹100 on 10 Nov
  sale(k, new Date(2026, 10, 20), { lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 'all' }); // after the 13th: not "so far"
  const d = buildDigest(k.s, { day: at(13), now: NIGHT });
  assert.equal(d.day, '2026-12-13');
  assert.deepEqual(d.compare.yesterday.sales, { now: 300 * R, before: 200 * R, diff: 100 * R, pct: 50 });
  assert.equal(d.compare.lastWeekday.sales.pct, 200);
  assert.equal(d.compare.week.sales.now, 500 * R); // 7–13 Dec
  assert.equal(d.compare.week.sales.before, 100 * R); // 30 Nov–6 Dec
  assert.deepEqual([d.compare.month.sales.now, d.compare.month.sales.before], [600 * R, 100 * R]);
  assert.equal(d.compare.year.sales.pct, null); // nothing last year: no made-up percentage
  assert.equal(d.top[0].itemId, k.ids.rice);
});

test('month "so far" on the 31st compares with the whole of a shorter month', () => {
  const p = periods(new Date(2027, 2, 31)); // 31 March 2027
  assert.equal(new Date(p.month.before[1]).getDate(), 1); // ends 1 March (exclusive): all of February
  assert.equal(new Date(p.month.before[1]).getMonth(), 2);
});

test('a slow day is told only at night, against the usual same weekday', () => {
  const k = shop();
  sale(k, at(6), { lines: [{ itemId: k.ids.rice, q: 20_000 }], paid: 'all' }); // ₹1000 last Sunday
  sale(k, new Date(2026, 10, 29), { lines: [{ itemId: k.ids.rice, q: 20_000 }], paid: 'all' }); // ₹1000 the Sunday before
  sale(k, at(13), { lines: [{ itemId: k.ids.rice, q: 4000 }], paid: 'all' }); // ₹200 today
  assert.equal(usualWeekday(k.s, at(13)), 1000 * R);
  assert.ok(!kinds(buildDigest(k.s, { day: at(13), now: at(13, 12) }).alerts).includes('slow_day'));
  assert.ok(kinds(buildDigest(k.s, { day: at(13), now: NIGHT, final: true }).alerts).includes('slow_day'));
});

test('nightly catch-up: every missed night once, shut days skipped, a second run does nothing', () => {
  const k = shop();
  sale(k, at(10), { lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 'all' });
  sale(k, at(12), { customerId: k.ids.sunita, lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 0 });
  put(k, (s) => L.quotePayment(s, { customerId: k.ids.sunita, amount: 1000 * R }), at(12, 18));
  const now = at(14, 8); // Monday morning, the app opens
  assert.deepEqual(daysToRun(k.s, null, now).map(dayKey), ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
  const first = runNightly(k.s, emptyNightly(), { now });
  assert.deepEqual(first.ran.map((d) => d.day), ['2026-12-10', '2026-12-12']); // 11th and 13th: shut
  assert.equal(first.saved.last, '2026-12-13');
  assert.deepEqual(first.saved.reports.map((r) => r.day), ['2026-12-12', '2026-12-10']); // newest first
  assert.equal(first.saved.reports[0].counts.high, 1);
  const again = runNightly(k.s, first.saved, { now });
  assert.equal(again.ran.length, 0);
  assert.deepEqual(again.saved, first.saved);

  const loud = untold(again.saved, first.ran.flatMap((d) => d.alerts));
  assert.deepEqual(loud.map((a) => a.kind), ['overpaid']);
  const told = markTold(again.saved, loud.map((a) => a.id));
  assert.equal(untold(told, first.ran.flatMap((d) => d.alerts)).length, 0);
});

test('a quiet, normal day has no alerts', () => {
  const k = shop();
  for (let d = 1; d <= 13; d += 1) {
    sale(k, at(d, 10), { lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 'all' });
    sale(k, at(d, 11), { customerId: k.ids.sunita, lines: [{ itemId: k.ids.soap, q: 1000 }], paid: 0 });
    put(k, (s) => L.quotePayment(s, { customerId: k.ids.sunita, amount: 35 * R }), at(d, 18));
  }
  assert.deepEqual(findAlerts(k.s, { day: at(13), now: NIGHT, final: true, usual: 135 * R }), []);
  assert.equal(RULES.overpayFactor, 3);
});

test('every alert kind has its words in Hindi, Marathi and English, with names filled in', async () => {
  const { DIGEST_TEXT, alertText, nightNote } = await import('../public/lib/digest-text.js');
  const k = shop();
  sale(k, at(13, 10), { customerId: k.ids.sunita, lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 0 });
  put(k, (s) => L.quotePayment(s, { customerId: k.ids.sunita, amount: 1000 * R }), at(13, 18));
  const kinds2 = Object.keys(DIGEST_TEXT.en.k);
  for (const lang of ['hi', 'mr']) assert.deepEqual(Object.keys(DIGEST_TEXT[lang].k), kinds2, lang);
  const [a] = findAlerts(k.s, { day: at(13), now: NIGHT });
  assert.equal(alertText(a, k.s, 'en'), 'Sunita Deshmukh owed ₹100 and paid ₹1,000: ₹900 extra. An extra zero? Give it back or keep it as advance.');
  assert.match(alertText(a, k.s, 'hi'), /₹900 ज़्यादा/);
  const note = nightNote(buildDigest(k.s, { day: at(13), now: NIGHT }), k.s, 'en', at(13));
  assert.match(note.title, /^Today's khata: ₹100/);
  assert.match(note.body, /^This week ₹100/); // 13 Dec 2026 is a Sunday: the week line comes first
  assert.match(note.body, /⚠ Sunita Deshmukh owed ₹100/);
});

test('dashboard chart: 7 days, this month by day, this year by month', async () => {
  const { series } = await import('../public/lib/digest.js');
  const k = shop();
  sale(k, at(7), { lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 'all' }); // ₹100, Monday 7 Dec
  sale(k, at(13), { lines: [{ itemId: k.ids.rice, q: 4000 }], paid: 'all' }); // ₹200, today
  sale(k, new Date(2026, 4, 2), { lines: [{ itemId: k.ids.rice, q: 2000 }], paid: 'all' }); // May
  const week = series(k.s, 'week', at(13));
  assert.deepEqual(week.map((b) => b.sales / R), [100, 0, 0, 0, 0, 0, 200]);
  assert.equal(week[6].current, true);
  assert.equal(series(k.s, 'day', at(13)).length, 7);
  const month = series(k.s, 'month', at(13));
  assert.equal(month.length, 13);
  assert.equal(month[6].sales, 100 * R);
  const year = series(k.s, 'year', at(13));
  assert.equal(year.length, 12);
  assert.equal(year[4].sales, 100 * R);
  assert.equal(year[11].sales, 300 * R);
  assert.equal(year[11].current, true);
  assert.equal(series(k.s, 'year', new Date(2026, 5, 10)).filter((b) => b.future).length, 6); // July–December still to come
});

test('a ticked alert stays cleared; every alert kind has a short title in all three languages', async () => {
  const { clearAlert, isCleared } = await import('../public/lib/nightly.js');
  const { DASH_TEXT, DIGEST_TEXT, alertFigure } = await import('../public/lib/digest-text.js');
  let saved = clearAlert(emptyNightly(), 'overpaid:e5');
  saved = clearAlert(saved, 'overpaid:e5');
  assert.deepEqual(saved.cleared, ['overpaid:e5']);
  assert.equal(isCleared(saved, 'overpaid:e5'), true);
  assert.equal(isCleared(saved, 'upiwrong:e6'), false);
  for (const lang of ['hi', 'mr', 'en']) assert.deepEqual(Object.keys(DASH_TEXT[lang].title).sort(), Object.keys(DIGEST_TEXT.en.k).sort(), lang);
  assert.equal(alertFigure({ amount: 1000 * R, extra: 900 * R }), 900 * R);
  assert.equal(alertFigure({ amount: 900 * R, diff: 810 * R }), 810 * R);
  assert.equal(DASH_TEXT.en.small(1), '1 small thing');
});

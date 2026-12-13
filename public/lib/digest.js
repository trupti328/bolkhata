// The nightly report and the payment checks.
//
// The khata lives on the phone, so the "nightly batch" runs on the phone too (nightly.js):
//   - buildDigest() works out one day: its numbers next to yesterday, the same weekday last week
//     and the usual day; the last 7 days, the month so far and the year so far next to the same
//     stretch before; and every entry of that day that looks wrong (alerts).
//   - Entries are never edited, only reversed, so any day can be worked out again at any time
//     and always gives the same answer.
// Pure: no browser code, so every rule is tested in Node. Money is whole paise.
import { activeEntries, findCustomer, findEntry, findItem, rangeStats, balances, limitOf, udhaarAge, Q } from './ledger.js';
import { reconcile } from './reconcile.js';
import { payerMatches } from './money-text.js';

const MIN = 60_000;
const ms = (iso) => new Date(iso).getTime();
const midnight = (y, m, d) => new Date(y, m, d).getTime();

// 'YYYY-MM-DD' in the phone's own time, and back to that day's midnight.
export function dayKey(date = new Date()) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function dayFromKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// When a number counts as odd. One place, so a shop (or a test) can see every limit.
export const RULES = {
  overpayFactor: 3, // paid 3× (or more) what was owed or billed
  overpayMin: 200_00, // ...and at least ₹200 extra: ₹5 over on a ₹2 bill is not worth a ping
  pairWindowMin: 30, // a UPI of the wrong amount is tied to a bill made within 30 minutes
  waitingAfterMin: 30, // a UPI bill with no money seen for 30 minutes
  twiceWindowMin: 10, // the same person paying the same amount twice within 10 minutes
  bigBillFactor: 5, // a bill 5× the shop's usual bill...
  bigBillMin: 500_00, // ...and at least ₹500
  historyDays: 30, // "usual" looks back this far
  minHistory: 10, // and needs this many bills before it means anything
  rateOffPct: 50, // sold at a rate 50% above or below the item's price
  bigDiscountPct: 20, // a discount of 20% of the bill or more
  discountMin: 20_00,
  undoneWarn: 500_00, // money taken, then undone with nothing in its place
  costJumpPct: 25, // the supplier charged 25% more per unit than last time
  oldUdhaarDays: 30, // udhaar this many days old with nothing paid against it
  slowPct: 50, // a day at half (or less) of the usual same weekday
  slowMin: 500_00,
  quietFrom: 0, // money entries between midnight...
  quietTo: 5, // ...and 5 am
};

// ---------- the report ----------

// The stretches a day is compared over, each as { now: [from, to), before: [from, to) } in ms.
// Month and year are "so far": 1–13 December next to 1–13 November, never a whole month.
export function periods(day) {
  const y = day.getFullYear();
  const m = day.getMonth();
  const d = day.getDate();
  const today = [midnight(y, m, d), midnight(y, m, d + 1)];
  const daysIn = (yy, mm) => new Date(yy, mm + 1, 0).getDate();
  return {
    yesterday: { now: today, before: [midnight(y, m, d - 1), midnight(y, m, d)] },
    lastWeekday: { now: today, before: [midnight(y, m, d - 7), midnight(y, m, d - 6)] },
    week: { now: [midnight(y, m, d - 6), today[1]], before: [midnight(y, m, d - 13), midnight(y, m, d - 6)] },
    month: { now: [midnight(y, m, 1), today[1]], before: [midnight(y, m - 1, 1), midnight(y, m - 1, Math.min(d, daysIn(y, m - 1)) + 1)] },
    year: { now: [midnight(y, 0, 1), today[1]], before: [midnight(y - 1, 0, 1), midnight(y - 1, m, Math.min(d, daysIn(y - 1, m)) + 1)] },
  };
}

// now against before: the difference and the percentage (null when there was nothing before).
export const change = (now, before) => ({ now, before, diff: now - before, pct: before > 0 ? Math.round(((now - before) * 100) / before) : null });

function compareRange(state, { now, before }) {
  const a = rangeStats(state, ...now);
  const b = rangeStats(state, ...before);
  return {
    sales: change(a.sales, b.sales), bills: change(a.saleCount, b.saleCount),
    udhaar: change(a.newUdhaar, b.newUdhaar), collected: change(a.collected, b.collected),
    upi: change(a.upi, b.upi), cash: change(a.cash, b.cash),
  };
}

// The usual sales of this weekday: the average of the same weekday over the last 4 weeks,
// counting only weeks the shop recorded something that day. null with under 2 such days.
export function usualWeekday(state, day) {
  const y = day.getFullYear();
  const m = day.getMonth();
  const d = day.getDate();
  const days = [1, 2, 3, 4].map((w) => rangeStats(state, midnight(y, m, d - 7 * w), midnight(y, m, d - 7 * w + 1)))
    .filter((s) => s.saleCount > 0);
  if (days.length < 2) return null;
  return Math.round(days.reduce((sum, s) => sum + s.sales, 0) / days.length);
}

// One day's report. final: the day is over (a nightly run), so "slow day" can be judged.
export function buildDigest(state, { day = new Date(), now = new Date(), final = false, rules = RULES } = {}) {
  const p = periods(day);
  const stats = rangeStats(state, ...p.yesterday.now);
  const compare = Object.fromEntries(Object.entries(p).map(([key, range]) => [key, compareRange(state, range)]));
  const usual = usualWeekday(state, day);
  const top = topSold(state, ...p.yesterday.now).slice(0, 3);
  const alerts = findAlerts(state, { day, now, final, usual, rules });
  const counts = { high: 0, warn: 0, info: 0 };
  for (const a of alerts) counts[a.level] += 1;
  return { day: dayKey(day), final, stats, compare, usual, top, alerts, counts };
}

function topSold(state, from, to) {
  const byItem = new Map();
  for (const e of activeEntries(state)) {
    if (e.type !== 'sale' || !(ms(e.at) >= from && ms(e.at) < to)) continue;
    for (const l of e.lines) byItem.set(l.itemId, (byItem.get(l.itemId) || 0) + l.amount);
  }
  return [...byItem].map(([itemId, amount]) => ({ itemId, amount })).sort((a, b) => b.amount - a.amount);
}

// ---------- alerts ----------
//
// Each alert: { id, kind, level, at, amount, entryId?, customerId?, ...numbers for its text }.
//   high: money is probably wrong right now (tell the shopkeeper at once)
//   warn: worth a look tonight
//   info: good to know
// The id is stable (kind + entry), so the same alert is never told twice.

// The user's own example: "the order was ₹100 but they paid ₹1000". How loud is a payment
// that is more than was owed? amount and owed in paise; owed 0 = nothing was owed at all.
// Returns 'high', 'warn', 'info' or null (not odd at all).
export function overpayLevel(amount, owed, rules = RULES) {
  const extra = amount - Math.max(owed, 0);
  if (extra <= 0) return null;
  if (owed > 0 && (amount === owed * 10 || amount === owed * 100)) return 'high'; // an extra zero: 100 → 1000
  if (owed > 0 && amount >= owed * rules.overpayFactor && extra >= rules.overpayMin) return 'high';
  if (extra >= rules.overpayMin) return 'warn'; // a big advance, or paid with nothing owed
  return owed <= 0 ? 'info' : null; // a small advance from someone who owed nothing
}

// An extra or a missing zero: 100 ↔ 1000, 50 ↔ 5. Shown as a hint, never acted on.
const zeroSlip = (got, expected) => expected > 0 && (got === expected * 10 || got * 10 === expected || got === expected * 100 || got * 100 === expected);

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : 0;
};

export function findAlerts(state, { day = new Date(), now = new Date(), final = false, usual = null, rules = RULES } = {}) {
  const y = day.getFullYear();
  const mo = day.getMonth();
  const d = day.getDate();
  const from = midnight(y, mo, d);
  const to = midnight(y, mo, d + 1);
  const inDay = (e) => ms(e.at) >= from && ms(e.at) < to;
  const active = activeEntries(state);
  const todays = active.filter(inDay);
  const alerts = [];
  const add = (a) => alerts.push(a);

  // 1. Paid more than owed: "Sunita owed ₹100 and paid ₹1000". quotePayment kept the advance,
  // so what was owed at that moment is amount − advance.
  for (const e of todays) {
    if (e.type !== 'payment' || !(e.advance > 0)) continue;
    const owed = e.amount - e.advance;
    const level = overpayLevel(e.amount, owed, rules);
    if (level) add({ id: `overpaid:${e.id}`, kind: 'overpaid', level, at: e.at, entryId: e.id, customerId: e.customerId, amount: e.amount, owed, extra: e.advance, slip: zeroSlip(e.amount, owed) });
  }

  // 2. A big note for a small bill: "₹2000 note for a ₹100 bill, ₹1900 change". Fine if it
  // was meant; a wrong note or wrong change shows up in the drawer tonight.
  for (const e of todays) {
    if (e.type !== 'sale' || !(e.change > 0)) continue;
    if (e.change >= rules.overpayMin && e.tendered >= e.paid * rules.overpayFactor) {
      add({ id: `change:${e.id}`, kind: 'big_change', level: 'warn', at: e.at, entryId: e.id, customerId: e.customerId || null, amount: e.tendered, bill: e.paid, change: e.change });
    }
  }

  // 3–6. UPI: the wrong amount, money with no bill, a bill with no money, paid twice.
  upiAlerts(state, { from, to, now, rules, add });

  // 7. A bill far bigger than this shop's usual bill: often a misheard number ("teen sau" for "teen").
  const past = active.filter((e) => e.type === 'sale' && ms(e.at) >= from - rules.historyDays * 86_400_000 && ms(e.at) < from).map((e) => e.total);
  if (past.length >= rules.minHistory) {
    const usualBill = median(past);
    for (const e of todays) {
      if (e.type === 'sale' && e.total >= rules.bigBillMin && e.total >= usualBill * rules.bigBillFactor) {
        add({ id: `bigbill:${e.id}`, kind: 'big_bill', level: 'warn', at: e.at, entryId: e.id, customerId: e.customerId || null, amount: e.total, usualBill });
      }
    }
  }

  // 8. Sold at a rate far from the item's price: "teen sabun 350 mein" for ₹35 soap.
  for (const e of todays) {
    if (e.type !== 'sale') continue;
    for (const l of e.lines) {
      const item = findItem(state, l.itemId);
      if (!item?.price || !l.unitPrice) continue;
      const off = Math.round(((l.unitPrice - item.price) * 100) / item.price);
      if (Math.abs(off) >= rules.rateOffPct) {
        add({ id: `rate:${e.id}:${l.itemId}`, kind: 'odd_rate', level: 'warn', at: e.at, entryId: e.id, itemId: l.itemId, amount: l.amount, rate: l.unitPrice, price: item.price, off });
      }
    }
  }

  // 9. A big discount.
  for (const e of todays) {
    if (e.type === 'sale' && e.discount >= rules.discountMin && e.discount * 100 >= e.subtotal * rules.bigDiscountPct) {
      add({ id: `discount:${e.id}`, kind: 'big_discount', level: 'warn', at: e.at, entryId: e.id, customerId: e.customerId || null, amount: e.discount, subtotal: e.subtotal, pct: Math.round((e.discount * 100) / e.subtotal) });
    }
  }

  // 10. Money taken, then undone with nothing saved in its place (a correction carries
  // `replaces`, a plain undo does not). Added up for the day: one line, not one per undo.
  const replaced = new Set(state.entries.filter((e) => e.replaces).map((e) => e.replaces));
  const undone = state.entries.filter((e) => e.type === 'reversal' && inDay(e))
    .map((r) => findEntry(state, r.reverses))
    .filter((e) => e && !replaced.has(e.id) && ((e.type === 'sale' && e.paid > 0) || e.type === 'payment'));
  if (undone.length) {
    const amount = undone.reduce((sum, e) => sum + (e.type === 'sale' ? e.paid : e.amount), 0);
    add({ id: `undone:${dayKey(day)}:${undone.length}`, kind: 'undone', level: amount >= rules.undoneWarn ? 'warn' : 'info', at: undone[undone.length - 1].at, amount, count: undone.length });
  }

  // 11. Udhaar over the customer's limit, checked only on days they took more.
  const bal = balances(state);
  const tookMore = new Set(todays.filter((e) => (e.type === 'sale' && e.udhaar > 0) || (e.type === 'opening_balance' && e.added)).map((e) => e.customerId));
  for (const id of tookMore) {
    const limit = limitOf(state, id);
    if (limit != null && bal.get(id) > limit) add({ id: `limit:${dayKey(day)}:${id}`, kind: 'over_limit', level: 'warn', at: new Date(to - 1).toISOString(), customerId: id, amount: bal.get(id), limit });
  }

  // 12. Cash handed back for returned goods.
  for (const e of todays) {
    if (e.type === 'return' && e.refund === 'cash' && e.amount >= rules.overpayMin) {
      add({ id: `refund:${e.id}`, kind: 'cash_refund', level: 'info', at: e.at, entryId: e.id, customerId: e.customerId || null, amount: e.amount });
    }
  }

  // 13. Money entries made in the middle of the night.
  const late = todays.filter((e) => ['sale', 'payment', 'return'].includes(e.type) && new Date(e.at).getHours() >= rules.quietFrom && new Date(e.at).getHours() < rules.quietTo);
  if (late.length) add({ id: `late:${dayKey(day)}:${late.length}`, kind: 'late_entry', level: 'info', at: late[0].at, count: late.length, amount: late.reduce((s, e) => s + (e.total ?? e.amount ?? 0), 0) });

  // 14. The supplier charged more per unit than last time (deliveries of one item with a cost).
  const lastCost = new Map();
  for (const e of active) {
    if (e.type !== 'stock_in' || e.cost == null || e.lines.length !== 1 || !(e.lines[0].q > 0)) continue;
    const { itemId, q } = e.lines[0];
    const perUnit = Math.round((e.cost * Q) / q);
    const before = lastCost.get(itemId);
    if (inDay(e) && before > 0) {
      const up = Math.round(((perUnit - before) * 100) / before);
      if (up >= rules.costJumpPct) add({ id: `cost:${e.id}`, kind: 'cost_jump', level: 'warn', at: e.at, entryId: e.id, itemId, amount: e.cost, perUnit, before, up });
    }
    lastCost.set(itemId, perUnit);
  }

  // 15. Udhaar that turned old today, so the reminder goes out on the right day, once.
  for (const c of state.customers) {
    if (!(bal.get(c.id) > 0)) continue;
    if (udhaarAge(state, c.id, day) === rules.oldUdhaarDays) {
      add({ id: `old:${dayKey(day)}:${c.id}`, kind: 'old_udhaar', level: 'info', at: new Date(to - 1).toISOString(), customerId: c.id, amount: bal.get(c.id), days: rules.oldUdhaarDays });
    }
  }

  // 16. A slow day, judged only once the day is over.
  if (final && usual != null && usual >= rules.slowMin) {
    const sales = rangeStats(state, from, to).sales;
    if (sales * 100 <= usual * rules.slowPct) add({ id: `slow:${dayKey(day)}`, kind: 'slow_day', level: 'info', at: new Date(to - 1).toISOString(), amount: sales, usual });
  }

  const rank = { high: 0, warn: 1, info: 2 };
  return alerts.sort((a, b) => rank[a.level] - rank[b.level] || ms(a.at) - ms(b.at));
}

function upiAlerts(state, { from, to, now, rules, add }) {
  const { rows, unmatched } = reconcile(state);
  const inDay = (t) => t >= from && t < to;
  // Bills still waiting for their UPI money (or an unknown-way bill no UPI matched).
  const open = [];
  for (const [id, row] of rows) {
    const e = findEntry(state, id);
    if (!e || !inDay(ms(e.at)) || !['waiting', 'missing', 'undecided'].includes(row.status)) continue;
    open.push({ id, at: ms(e.at), iso: e.at, amount: row.amount, customerId: row.customerId, status: row.status });
  }
  const loose = unmatched.filter((a) => inDay(a.at));
  const paired = new Set();
  const used = new Set();
  const win = rules.pairWindowMin * MIN;

  // 3. A UPI of the wrong amount for a bill: ₹1000 came for a ₹100 bill (an extra zero), or ₹50 for ₹500.
  for (const a of loose) {
    let candidates = open.filter((x) => !paired.has(x.id) && Math.abs(a.at - x.at) <= win && x.amount !== a.amount);
    if (a.payer) {
      const named = candidates.filter((x) => x.customerId && payerMatches(a.payer, findCustomer(state, x.customerId)?.name));
      if (named.length) candidates = named;
      else if (candidates.some((x) => x.customerId)) candidates = candidates.filter((x) => !x.customerId); // a named bill for someone else is not this one
    }
    if (candidates.length !== 1) continue; // two or more bills could be it: never guess
    const x = candidates[0];
    // A bill paid in two parts (₹50 + ₹50 for ₹100) is not a wrong amount.
    const parts = loose.filter((b) => Math.abs(b.at - x.at) <= win && (!a.payer || b.payer === a.payer)).reduce((s, b) => s + b.amount, 0);
    if (parts === x.amount) continue;
    paired.add(x.id);
    used.add(a.id);
    add({ id: `upiwrong:${a.id}`, kind: a.amount > x.amount ? 'upi_more' : 'upi_less', level: 'high', at: new Date(a.at).toISOString(), entryId: x.id, customerId: x.customerId, payer: a.payer, amount: a.amount, expected: x.amount, diff: Math.abs(a.amount - x.amount), slip: zeroSlip(a.amount, x.amount) });
  }

  // 4. UPI money that no bill or payment explains.
  for (const a of loose) {
    if (used.has(a.id)) continue;
    add({ id: `upinone:${a.id}`, kind: 'upi_unknown', level: a.amount >= rules.overpayMin ? 'warn' : 'info', at: new Date(a.at).toISOString(), payer: a.payer, amount: a.amount, source: a.source });
  }

  // 5. A UPI bill whose money never showed: 'missing' after a bank check is sure; 'waiting' is
  // told only after a while, and only if this phone hears UPI at all (else every bill would wait).
  const hearsUpi = activeEntries(state).some((e) => e.type === 'upi_in' && e.source !== 'voice' && ms(e.at) >= from - 7 * 86_400_000 && ms(e.at) < to);
  for (const x of open) {
    if (paired.has(x.id) || x.status === 'undecided') continue;
    if (x.status === 'missing') add({ id: `upimiss:${x.id}`, kind: 'upi_missing', level: 'high', at: x.iso, entryId: x.id, customerId: x.customerId, amount: x.amount });
    else if (hearsUpi && now.getTime() - x.at >= rules.waitingAfterMin * MIN) add({ id: `upiwait:${x.id}`, kind: 'upi_waiting', level: 'warn', at: x.iso, entryId: x.id, customerId: x.customerId, amount: x.amount });
  }

  // 6. The same person paying the same amount twice within minutes, from the same app or SMS
  // (a soundbox and an alert of one payment are two sources, not two payments; one ref is one payment).
  const ins = activeEntries(state).filter((e) => e.type === 'upi_in' && e.payer && inDay(ms(e.at))).sort((a, b) => ms(a.at) - ms(b.at));
  for (let i = 1; i < ins.length; i += 1) {
    const b = ins[i];
    const a = ins.slice(0, i).reverse().find((p) => p.amount === b.amount && p.source === b.source && payerMatches(p.payer, b.payer) && ms(b.at) - ms(p.at) <= rules.twiceWindowMin * MIN);
    if (!a || (a.ref && a.ref === b.ref)) continue;
    add({ id: `twice:${b.id}`, kind: 'upi_twice', level: 'warn', at: b.at, payer: b.payer, amount: b.amount, minutes: Math.max(1, Math.round((ms(b.at) - ms(a.at)) / MIN)) });
  }
}

// ---------- the Today tab's chart ----------

// Which comparison each period of the dashboard uses.
export const PERIOD_COMPARE = { day: 'yesterday', week: 'week', month: 'month', year: 'year' };

// The bars for a period, oldest first: [{ key, from, sales, bills, current, future }].
//   day, week: the last 7 days (today is the current bar)
//   month:     every day of this month so far
//   year:      every month of this year (months still to come are empty and marked future)
export function series(state, period = 'day', day = new Date()) {
  const y = day.getFullYear();
  const m = day.getMonth();
  const d = day.getDate();
  const bar = (key, from, to, current = false, future = false) => {
    const s = future ? { sales: 0, saleCount: 0 } : rangeStats(state, from, to);
    return { key, from, sales: s.sales, bills: s.saleCount, current, future };
  };
  if (period === 'year') {
    return Array.from({ length: 12 }, (_, i) => bar(`m${i}`, midnight(y, i, 1), midnight(y, i + 1, 1), i === m, i > m));
  }
  if (period === 'month') {
    return Array.from({ length: d }, (_, i) => bar(dayKey(new Date(y, m, i + 1)), midnight(y, m, i + 1), midnight(y, m, i + 2), i + 1 === d));
  }
  return Array.from({ length: 7 }, (_, i) => bar(dayKey(new Date(y, m, d - 6 + i)), midnight(y, m, d - 6 + i), midnight(y, m, d - 5 + i), i === 6));
}

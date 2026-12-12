// Payment truth: which UPI sales and payments really arrived.
//
// Expected: every active sale or payment saved with via='upi'.
// Arrivals: every active 'upi_in' entry (soundbox, payment alert, bank SMS).
// Status is worked out here every time, never stored, so undo and corrections
// stay consistent with the rest of the ledger.
//
//   ✔  confirmed   one source saw the money
//   ✔✔ double      two different sources saw it
//   ⏳ waiting     nothing yet
//   ✖  missing     a bank check ran after it and the money still isn't there
import { activeEntries, findCustomer } from './ledger.js';
import { payerMatches } from './money-text.js';

export const WINDOW = 5 * 60_000; // soundbox and alerts: within 5 minutes either side

const time = (e) => new Date(e.at).getTime();
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

export function reconcile(state, { window = WINDOW } = {}) {
  const active = activeEntries(state);
  const expected = active
    .filter((e) => e.via === 'upi' && ((e.type === 'sale' && e.paid > 0) || e.type === 'payment'))
    .map((e) => ({ id: e.id, amount: e.type === 'sale' ? e.paid : e.amount, at: time(e), customerId: e.customerId || null, sources: [], shared: 0 }))
    .sort((a, b) => a.at - b.at);
  const seenRefs = new Set();
  const arrivals = active
    .filter((e) => e.type === 'upi_in')
    .filter((e) => { if (!e.ref) return true; if (seenRefs.has(e.ref)) return false; seenRefs.add(e.ref); return true; })
    .map((e) => ({ id: e.id, amount: e.amount, at: time(e), source: e.source, payer: e.payer || null, app: e.app || null, matched: null }))
    .sort((a, b) => a.at - b.at);
  const checks = active.filter((e) => e.type === 'bank_check').map(time);

  const fits = (x, a) => x.amount === a.amount
    && !x.sources.includes(a.source)
    && (a.source === 'sms' ? sameDay(x.at, a.at) && a.at >= x.at - window : Math.abs(a.at - x.at) <= window);

  for (const a of arrivals) {
    let candidates = expected.filter((x) => fits(x, a));
    if (!candidates.length) continue;
    // A name in the alert or SMS beats the oldest-first rule.
    if (a.payer) {
      const named = candidates.filter((x) => x.customerId && payerMatches(a.payer, findCustomer(state, x.customerId)?.name));
      if (named.length) candidates = named;
    }
    const pick = candidates[0]; // oldest first; never pretend to know which of two equal amounts
    pick.sources.push(a.source);
    if (candidates.length > 1) pick.shared = Math.max(pick.shared, candidates.length);
    a.matched = pick.id;
  }

  const rows = new Map();
  const totals = { confirmed: 0, double: 0, waiting: 0, missing: 0, verifiedAmount: 0, waitingAmount: 0, missingAmount: 0 };
  for (const x of expected) {
    const checked = checks.some((c) => c >= x.at + window || (c >= x.at && sameDay(c, x.at)));
    const status = x.sources.length >= 2 ? 'double' : x.sources.length === 1 ? 'confirmed' : checked ? 'missing' : 'waiting';
    rows.set(x.id, { status, sources: x.sources, amount: x.amount, customerId: x.customerId, shared: x.shared });
    totals[status] += 1;
    if (status === 'double' || status === 'confirmed') totals.verifiedAmount += x.amount;
    else totals[`${status}Amount`] += x.amount;
  }

  // Money with no sale: the same payment told by two sources counts once.
  const unmatched = [];
  for (const a of arrivals.filter((x) => !x.matched)) {
    const twin = unmatched.find((u) => u.amount === a.amount && u.source !== a.source && Math.abs(u.at - a.at) <= window);
    if (twin) { twin.sources.push(a.source); twin.payer = twin.payer || a.payer; continue; }
    unmatched.push({ id: a.id, amount: a.amount, at: a.at, source: a.source, sources: [a.source], payer: a.payer, app: a.app });
  }
  return { rows, unmatched, totals };
}

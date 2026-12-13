// Payment truth: which UPI sales and payments really arrived.
//
// Expected: every active sale or payment saved with via='upi', and every sale saved with
// via='unknown' (no payment word was said, so it may or may not be UPI).
// Arrivals: every active 'upi_in' entry (soundbox, payment alert, bank SMS).
// Status is worked out here every time, never stored, so undo and corrections
// stay consistent with the rest of the ledger.
//
//   ✔  confirmed   one source saw the money
//   ✔✔ double      two different sources saw it
//   ⏳ waiting     nothing yet
//   ✖  missing     a bank check ran after it and the money still isn't there
//   ?  undecided   an unknown-way sale that no UPI matched: maybe cash, never chased
//
// Two kinds of explicit link beat matching by amount: a payment saved from an offer carries the
// `arrivalId` it was made from, and an `upi_link` entry ties one arrival to several sales.
import { activeEntries, findCustomer, upiOf } from './ledger.js';
import { payerMatches } from './money-text.js';

export const WINDOW = 5 * 60_000; // soundbox and alerts: within 5 minutes either side

const time = (e) => new Date(e.at).getTime();
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const isUnknownSale = (e) => e.type === 'sale' && e.via === 'unknown' && e.paid > 0;

export function reconcile(state, { window = WINDOW } = {}) {
  const active = activeEntries(state);
  const expected = active
    .filter((e) => (e.via === 'upi' && ((e.type === 'sale' && upiOf(e) > 0) || e.type === 'payment')) || isUnknownSale(e))
    .map((e) => ({ id: e.id, amount: isUnknownSale(e) ? e.paid : upiOf(e), at: time(e), customerId: e.customerId || null, sources: [], shared: 0, unknown: isUnknownSale(e), arrivalId: e.arrivalId || null }))
    .sort((a, b) => a.at - b.at);
  const seenRefs = new Set();
  const arrivals = active
    .filter((e) => e.type === 'upi_in')
    .filter((e) => { if (!e.ref) return true; if (seenRefs.has(e.ref)) return false; seenRefs.add(e.ref); return true; })
    .map((e) => ({ id: e.id, amount: e.amount, at: time(e), source: e.source, payer: e.payer || null, app: e.app || null, matched: null }))
    .sort((a, b) => a.at - b.at);
  const checks = active.filter((e) => e.type === 'bank_check').map(time);

  // Explicit links first: they hold even when the times are far apart.
  const arrivalById = new Map(arrivals.map((a) => [a.id, a]));
  const exById = new Map(expected.map((x) => [x.id, x]));
  for (const x of expected) {
    const a = x.arrivalId ? arrivalById.get(x.arrivalId) : null;
    if (a && !a.matched) { x.sources.push(a.source); a.matched = x.id; }
  }
  for (const link of active.filter((e) => e.type === 'upi_link')) {
    const a = arrivalById.get(link.arrivalId);
    if (!a || a.matched) continue;
    const rows = (link.entryIds || []).map((id) => exById.get(id)).filter(Boolean);
    if (!rows.length) continue;
    for (const x of rows) x.sources.push(a.source);
    a.matched = rows[0].id;
  }

  const fits = (x, a) => x.amount === a.amount
    && !x.sources.includes(a.source)
    && (a.source === 'sms' ? sameDay(x.at, a.at) && a.at >= x.at - window : Math.abs(a.at - x.at) <= window);

  for (const a of arrivals.filter((x) => !x.matched)) {
    let candidates = expected.filter((x) => fits(x, a));
    if (!candidates.length) continue;
    // A name in the alert or SMS beats the oldest-first rule.
    if (a.payer) {
      const named = candidates.filter((x) => x.customerId && payerMatches(a.payer, findCustomer(state, x.customerId)?.name));
      if (named.length) candidates = named;
    }
    // An unknown-way sale yields to a sale known to be UPI: the UPI one was waiting for money.
    const known = candidates.filter((x) => !x.unknown);
    if (known.length) candidates = known;
    const pick = candidates[0]; // oldest first; never pretend to know which of two equal amounts
    pick.sources.push(a.source);
    if (candidates.length > 1) pick.shared = Math.max(pick.shared, candidates.length);
    a.matched = pick.id;
  }

  const rows = new Map();
  const totals = { confirmed: 0, double: 0, waiting: 0, missing: 0, undecided: 0, verifiedAmount: 0, waitingAmount: 0, missingAmount: 0, undecidedAmount: 0 };
  for (const x of expected) {
    const checked = checks.some((c) => c >= x.at + window || (c >= x.at && sameDay(c, x.at)));
    const status = x.sources.length >= 2 ? 'double' : x.sources.length === 1 ? 'confirmed' : x.unknown ? 'undecided' : checked ? 'missing' : 'waiting';
    rows.set(x.id, { status, sources: x.sources, amount: x.amount, customerId: x.customerId, shared: x.shared, ...(x.unknown ? { unknown: true } : {}) });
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

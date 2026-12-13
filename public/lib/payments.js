// Payment truth, as actions on the khata. app.js shows and speaks; the decisions
// are here so they can be tested:
//   addArrival     money reported by a soundbox, a payment alert or a bank SMS
//   acceptOffer    "Suresh Jain paid 800": put it on his udhaar, linked to that arrival
//   acceptCombo    one UPI paid two or three orders: tie them to it
//   bankCheck      read the day's bank SMS and mark what never arrived
//   moveToUdhaar   a UPI sale whose money never came becomes udhaar
import * as L from './ledger.js';
import { reconcile } from './reconcile.js';
import { parseBankMessages } from './sms.js';

const statusOf = (state, id) => reconcile(state).rows.get(id)?.status || null;

export const COMBO_WINDOW = 10 * 60_000; // orders paid by one UPI: the last 10 minutes

// The one customer who owes money and whom a payer name points to, or null. A full name must match
// the whole name; a first name alone must be only one owing customer's ("Ramesh" with two Rameshes
// owing is not guessed).
function customerFor(state, payer) {
  if (!payer) return null;
  const words = String(payer).toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const owing = state.customers.filter((c) => L.balanceOf(state, c.id) > 0);
  const score = (c) => {
    const name = c.name.toLowerCase().split(/\s+/);
    if (name.join(' ') === words.join(' ')) return 2;
    if (words.length === 1 && name[0] === words[0]) return 1;
    return 0;
  };
  const best = Math.max(0, ...owing.map(score));
  const hits = owing.filter((c) => best > 0 && score(c) === best);
  return hits.length === 1 ? hits[0] : null;
}

// Two or three UPI (or unknown-way) sales from the last 10 minutes, still unpaid, whose amounts add up
// exactly to the money that came. Only an unambiguous answer counts: two different sets means no guess.
function findCombo(state, arrival) {
  const rows = reconcile(state).rows;
  const at = new Date(arrival.at).getTime();
  const open = [];
  for (const [id, row] of rows) {
    const e = L.findEntry(state, id);
    if (e?.type !== 'sale' || row.sources.length) continue;
    const t = new Date(e.at).getTime();
    if (t > at + 60_000 || t < at - COMBO_WINDOW) continue;
    open.push({ id, amount: row.amount, t });
  }
  open.sort((a, b) => a.t - b.t);
  for (const size of [2, 3]) {
    const found = [];
    const pick = (start, chosen, sum) => {
      if (chosen.length === size) { if (sum === arrival.amount) found.push(chosen.map((x) => x.id)); return; }
      for (let i = start; i < open.length; i += 1) pick(i + 1, [...chosen, open[i]], sum + open[i].amount);
    };
    pick(0, [], 0);
    if (found.length === 1) return found[0];
    if (found.length > 1) return null;
  }
  return null;
}

// -> { state, entry, matched: { entryId, customerId, amount } | null,
//      offerPayment: { customerId, amount } | null,   the payer is a customer who owes, no sale matched
//      combo: [entryId] | null }                     no single sale matched, but 2-3 recent ones add up
export function addArrival(state, { amount, source, payer, ref, app }, { now = new Date() } = {}) {
  const before = reconcile(state).rows;
  const res = L.record(state, L.quoteArrival({ amount, source, payer, ref, app }), { now });
  const after = reconcile(res.state);
  let matched = null;
  for (const [id, row] of after.rows) {
    const was = before.get(id);
    if (row.sources.length > (was?.sources.length || 0)) matched = { entryId: id, customerId: row.customerId, amount: row.amount, status: row.status };
  }
  let offerPayment = null;
  let combo = null;
  // Still money with no sale (a repeat of an arrival already told is not here at all).
  if (!matched && after.unmatched.some((u) => u.id === res.entry.id)) {
    const who = customerFor(res.state, payer);
    if (who) offerPayment = { customerId: who.id, amount };
    combo = findCombo(res.state, res.entry);
  }
  return { state: res.state, entry: res.entry, matched, offerPayment, combo };
}

// The payer's name pointed to a customer who owes: record their UPI payment, linked to that arrival so
// the arrival and the payment show as one confirmed payment.
// -> { state, entry }
export function acceptOffer(state, arrivalId, { now = new Date(), heard = '' } = {}) {
  const arrival = L.findEntry(state, arrivalId);
  if (!arrival || arrival.type !== 'upi_in' || L.isReversed(state, arrivalId)) throw new L.LedgerError('not_an_arrival', arrivalId);
  if (L.activeEntries(state).some((e) => e.arrivalId === arrivalId)) throw new L.LedgerError('already_linked', arrivalId);
  if (!reconcile(state).unmatched.some((u) => u.id === arrivalId)) throw new L.LedgerError('already_matched', arrivalId);
  const who = customerFor(state, arrival.payer);
  if (!who) throw new L.LedgerError('no_offer', arrivalId);
  const draft = { ...L.quotePayment(state, { customerId: who.id, amount: arrival.amount, via: 'upi' }), arrivalId };
  return L.record(state, draft, { now, heard });
}

// One UPI paid several orders: an explicit link from the arrival to those sales (entry type
// 'upi_link'), which reconcile honours before it matches by amount. The amounts must add up exactly.
// -> { state, entry }
export function acceptCombo(state, arrivalId, entryIds, { now = new Date(), heard = '' } = {}) {
  const arrival = L.findEntry(state, arrivalId);
  if (!arrival || arrival.type !== 'upi_in' || L.isReversed(state, arrivalId)) throw new L.LedgerError('not_an_arrival', arrivalId);
  const ids = [...new Set(entryIds || [])];
  if (ids.length < 2) throw new L.LedgerError('combo_needs_two', ids);
  const truth = reconcile(state);
  if (!truth.unmatched.some((u) => u.id === arrivalId)) throw new L.LedgerError('already_matched', arrivalId);
  let sum = 0;
  for (const id of ids) {
    const row = truth.rows.get(id);
    if (!row || row.sources.length || L.findEntry(state, id)?.type !== 'sale') throw new L.LedgerError('not_open_sale', id);
    sum += row.amount;
  }
  if (sum !== arrival.amount) throw new L.LedgerError('combo_sum', { sum, amount: arrival.amount });
  return L.record(state, { type: 'upi_link', arrivalId, entryIds: ids }, { now, heard });
}

// Bank SMS text (may be empty) -> the credits are recorded, then a bank check.
// -> { state, missing: [{ entryId, customerId, amount }] } (only the newly missing ones)
export function bankCheck(state, smsText = '', { now = new Date() } = {}) {
  let s = state;
  const before = reconcile(s).rows;
  for (const m of parseBankMessages(smsText)) s = L.record(s, L.quoteArrival({ amount: m.amount, source: 'sms', payer: m.payer, ref: m.ref }), { now }).state;
  s = L.record(s, L.quoteBankCheck(), { now }).state;
  const missing = [];
  for (const [id, row] of reconcile(s).rows) {
    if (row.status === 'missing' && before.get(id)?.status !== 'missing') missing.push({ entryId: id, customerId: row.customerId, amount: row.amount });
  }
  return { state: s, missing };
}

// A missing UPI sale: the same goods, now on the customer's udhaar (a correction,
// so the old entry stays visible; the cash part of a split sale stays paid). A missing UPI payment is reversed: the udhaar it
// cleared comes back. A walk-in sale has no account: needs_customer.
export function moveToUdhaar(state, entryId, { now = new Date(), heard = '' } = {}) {
  const e = L.findEntry(state, entryId);
  if (!e || statusOf(state, entryId) !== 'missing') throw new L.LedgerError('not_missing', entryId);
  if (!e.customerId) throw new L.LedgerError('needs_customer', entryId);
  if (e.type === 'payment') return L.reverse(state, entryId, { now, heard });
  const draft = { ...L.quoteSaleAt(e, e.paid - L.upiOf(e)) };
  return L.correct(state, entryId, draft, { now, heard });
}

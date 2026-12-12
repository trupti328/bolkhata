// Payment truth, as actions on the khata. app.js shows and speaks; the decisions
// are here so they can be tested:
//   addArrival     money reported by a soundbox, a payment alert or a bank SMS
//   bankCheck      read the day's bank SMS and mark what never arrived
//   moveToUdhaar   a UPI sale whose money never came becomes udhaar
import * as L from './ledger.js';
import { reconcile } from './reconcile.js';
import { parseBankMessages } from './sms.js';

const statusOf = (state, id) => reconcile(state).rows.get(id)?.status || null;

// -> { state, entry, matched: { entryId, customerId, amount } | null }
export function addArrival(state, { amount, source, payer, ref, app }, { now = new Date() } = {}) {
  const before = reconcile(state).rows;
  const res = L.record(state, L.quoteArrival({ amount, source, payer, ref, app }), { now });
  const after = reconcile(res.state);
  let matched = null;
  for (const [id, row] of after.rows) {
    const was = before.get(id);
    if (row.sources.length > (was?.sources.length || 0)) matched = { entryId: id, customerId: row.customerId, amount: row.amount, status: row.status };
  }
  return { state: res.state, entry: res.entry, matched };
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

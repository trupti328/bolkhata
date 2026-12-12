// Matches money that came in (payment alerts) with what the khata says was paid.
//
// In a real shop the customer often pays first (the alert comes, then the owner
// says the sale), or the other way round. So an alert and an entry match when
// the amount is the same and they are at most 5 minutes apart, in either order.
// Each alert ticks off at most one entry, and each entry at most one alert.
// When several could match, the payer's name decides first, then an entry said
// with UPI, then the closest in time. Nothing is guessed beyond that.
//
// Status is worked out each time from the khata and the alerts, never stored.

export const WINDOW_MS = 5 * 60 * 1000;

// Entries that took money in: a sale's paid part, or an udhaar payment.
// Undone and corrected entries don't count (their reversal is in the khata).
export function moneyEntries(state) {
  const entries = (state && state.entries) || [];
  const reversed = new Set(entries.filter((e) => e.type === 'reversal').map((e) => e.reverses));
  const out = [];
  for (const e of entries) {
    if (reversed.has(e.id)) continue;
    const amount = e.type === 'sale' ? e.paid : e.type === 'payment' ? e.amount : 0;
    if (!(amount > 0)) continue;
    out.push({ id: e.id, type: e.type, amount, at: Date.parse(e.at), customerId: e.customerId || null, via: e.via || null });
  }
  return out;
}

const words = (s) => String(s || '').toLowerCase().split(/[^a-zऀ-ॿ]+/).filter((w) => w.length >= 3);

// How well the payer's name ("SUNITA DESHMUKH", "sunita@okicici") fits this
// customer: the number of their name words in it. 0 = not at all.
function nameFit(payer, customer) {
  if (!payer || !customer) return 0;
  const said = new Set(words(String(payer).split('@')[0]));
  return new Set([...words(customer.name), ...words(customer.nameLocal)].filter((w) => said.has(w))).size;
}

/**
 * alerts: from moneyIn() (oldest first). Returns:
 *   alerts:  [{ alert, entryId, status: 'matched' | 'new' | 'unclaimed' }]
 *   entries: Map entryId -> { status: 'received' | 'waiting' | 'missing', alertKey }
 *            for entries matched to an alert, and entries said with UPI.
 */
export function reconcile(state, alerts, now = Date.now()) {
  const entries = moneyEntries(state);
  const customers = new Map(((state && state.customers) || []).map((c) => [c.id, c]));
  const used = new Set();
  const result = { alerts: [], entries: new Map() };

  for (const alert of [...(alerts || [])].sort((a, b) => a.at - b.at)) {
    // An alert the shopkeeper claimed later ("add as Sunita's payment") also
    // counts from the moment it was claimed.
    const gap = (e) => Math.min(Math.abs(e.at - alert.at), alert.claimedAt ? Math.abs(e.at - alert.claimedAt) : Infinity);
    const options = entries.filter((e) => !used.has(e.id) && e.amount === alert.amount && gap(e) <= WINDOW_MS);
    const score = (e) => [
      -nameFit(alert.payer, customers.get(e.customerId)),
      e.via === 'upi' ? 0 : 1,
      gap(e),
    ];
    options.sort((a, b) => {
      const x = score(a);
      const y = score(b);
      return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    });
    const best = options[0];
    if (best) {
      used.add(best.id);
      result.entries.set(best.id, { status: 'received', alertKey: alert.key });
      result.alerts.push({ alert, entryId: best.id, status: 'matched' });
    } else {
      result.alerts.push({ alert, entryId: null, status: now - alert.at <= WINDOW_MS ? 'new' : 'unclaimed' });
    }
  }

  // Said with UPI but no alert yet: waiting for 5 minutes, then missing.
  for (const e of entries) {
    if (e.via !== 'upi' || result.entries.has(e.id)) continue;
    result.entries.set(e.id, { status: now - e.at <= WINDOW_MS ? 'waiting' : 'missing', alertKey: null });
  }
  return result;
}

// The khata customer an alert's payer name points to: the one that fits best,
// only if no other fits as well ("Ramesh" alone fits two Rameshes: nobody).
export function customerFor(state, payer) {
  const scored = ((state && state.customers) || []).map((c) => [nameFit(payer, c), c]).filter(([s]) => s > 0);
  scored.sort((a, b) => b[0] - a[0]);
  if (!scored.length || (scored[1] && scored[1][0] === scored[0][0])) return null;
  return scored[0][1];
}

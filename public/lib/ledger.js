// BolKhata ledger: an append-only record of everything that happened in the shop.
//
// Rules this file enforces:
//   - Money is whole paise (integers). Quantities are thousandths of a unit
//     (integers), so 250 g of a kg item is q = 250. Nothing drifts with floating point.
//   - Entries are never edited or deleted. A fix adds a "reversal" entry that
//     cancels an earlier one, then a new entry. Balances and stock are always
//     recalculated from the entries, including opening balances and opening stock.
//   - Every function is pure: it takes a state and returns a new one. The same code
//     runs in the browser and in the Node tests.

export const Q = 1000; // quantity scale: q = 1000 means one unit (1 kg, 1 packet, ...)
export const UNITS = ['kg', 'g', 'litre', 'ml', 'packet', 'piece', 'dozen'];

export class LedgerError extends Error {
  constructor(code, detail) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

export function emptyState() {
  return { version: 1, seq: 0, items: [], customers: [], entries: [] };
}

// idTag: set on a device once its khata syncs with Google Drive, so two phones adding
// entries at the same time never make the same id ("e57a3" on one, "e57k9" on the other).
function nextId(state, prefix) {
  const seq = state.seq + 1;
  return [{ ...state, seq }, `${prefix}${seq}${state.idTag || ''}`];
}

export const findItem = (state, id) => state.items.find((i) => i.id === id);
export const findCustomer = (state, id) => state.customers.find((c) => c.id === id);
export const findEntry = (state, id) => state.entries.find((e) => e.id === id);

// ---------- catalogue ----------

export function addItem(state, { key, names, aliases = [], unit, price, reorderAt = 0 }) {
  if (!UNITS.includes(unit)) throw new LedgerError('bad_unit', unit);
  if (!Number.isInteger(price) || price <= 0) throw new LedgerError('bad_price', price);
  const [next, id] = nextId(state, 'i');
  const item = { id, key: key || id, names, aliases, unit, price, reorderAt };
  return { state: { ...next, items: [...next.items, item] }, id };
}

// name/area are in Latin letters (used for matching and English);
// nameLocal/areaLocal are the Devanagari forms shown in Hindi and Marathi.
export function addCustomer(state, { name, area = '', phone = '', nameLocal = '', areaLocal = '' }) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  if (!clean) throw new LedgerError('bad_name');
  const [next, id] = nextId(state, 'c');
  const customer = { id, name: clean, area, phone, nameLocal: String(nameLocal || '').trim(), areaLocal: String(areaLocal || '').trim() };
  return { state: { ...next, customers: [...next.customers, customer] }, id };
}

// A new selling price from now on. Past sales keep the price they were sold at: every sale
// line stores its own unitPrice, so history does not change.
export function setItemPrice(state, itemId, price) {
  if (!findItem(state, itemId)) throw new LedgerError('unknown_item', itemId);
  if (!Number.isInteger(price) || price <= 0) throw new LedgerError('bad_price', price);
  return { state: { ...state, items: state.items.map((i) => (i.id === itemId ? { ...i, price } : i)) } };
}

// ---------- quotes: turn what was said into a priced draft, store nothing ----------

export const lineAmount = (q, unitPrice) => Math.round((q * unitPrice) / Q);

function priceLine(state, line) {
  const item = findItem(state, line.itemId);
  if (!item) throw new LedgerError('unknown_item', line.itemId);
  const unitPrice = line.unitPrice ?? item.price;
  if (!Number.isInteger(unitPrice) || unitPrice <= 0) throw new LedgerError('bad_price', line);
  if (line.q == null && line.amount != null) {
    // "bees rupaye ki cheeni": the money is fixed and the quantity follows from the price.
    if (!Number.isInteger(line.amount) || line.amount <= 0) throw new LedgerError('bad_amount', line);
    return { itemId: item.id, q: Math.round((line.amount * Q) / unitPrice), unitPrice, amount: line.amount };
  }
  if (!Number.isInteger(line.q) || line.q <= 0) throw new LedgerError('bad_quantity', line);
  // "teen sabun 35 mein": a price said for this quantity is kept exactly as said, so the
  // bill is never ₹35.01 from a rate rounded to whole paise.
  if (line.amount != null) {
    if (!Number.isInteger(line.amount) || line.amount <= 0) throw new LedgerError('bad_amount', line);
    return { itemId: item.id, q: line.q, unitPrice: Math.max(1, Math.round((line.amount * Q) / line.q)), amount: line.amount };
  }
  return { itemId: item.id, q: line.q, unitPrice, amount: lineAmount(line.q, unitPrice) };
}

// The goods of a sale at their prices, before any discount: { priced, subtotal }.
export function priceSale(state, lines) {
  if (!lines.length) throw new LedgerError('no_items');
  const priced = lines.map((line) => priceLine(state, line));
  return { priced, subtotal: priced.reduce((sum, l) => sum + l.amount, 0) };
}

// How much of a sale or payment came by UPI (the rest of a sale was cash). One rule for
// every place that asks "did this money have to arrive in the bank?".
export const upiOf = (e) => e.upiPaid ?? (e.via === 'upi' ? (e.type === 'sale' ? e.paid : e.amount) : 0) ?? 0;

// paid: whole paise, or 'all' for a fully paid (cash) sale. paid is everything handed over, UPI and cash.
// discount: whole paise taken off the bill (0 to the subtotal); total = subtotal - discount, and
//   paid and udhaar are worked out from that net total.
// via: 'upi' when money came by UPI (kept so payments can be checked later); cash has no via.
// upiPaid: a split sale ("50 PhonePe se aur 40 cash"): the UPI part of paid; the rest was cash.
// tendered: the note the customer handed over ("500 ka note diya"); change is what goes back.
// via 'unknown': no payment word was said; paid in full, but cash / UPI / udhaar is chosen later
// (setHowPaid) or settled when a UPI of that exact amount arrives (reconcile.js).
export function quoteSale(state, { customerId = null, lines = [], paid: paidIn, via, discount: discountIn = 0, upiPaid = null, tendered = null }) {
  const { priced, subtotal } = priceSale(state, lines);
  const discount = discountIn ?? 0;
  if (!Number.isInteger(discount) || discount < 0) throw new LedgerError('bad_discount', discount);
  if (discount > subtotal) throw new LedgerError('discount_too_big', { discount, subtotal });
  const total = subtotal - discount;
  const paid = paidIn === 'all' ? total : paidIn;
  if (!Number.isInteger(paid) || paid < 0) throw new LedgerError('bad_paid', paid);
  if (paid > total) throw new LedgerError('paid_more_than_total', { paid, total });
  if (upiPaid != null && (!Number.isInteger(upiPaid) || upiPaid < 0)) throw new LedgerError('bad_upi', upiPaid);
  if (upiPaid > paid) throw new LedgerError('upi_more_than_paid', { upiPaid, paid });
  if (customerId && !findCustomer(state, customerId)) throw new LedgerError('unknown_customer', customerId);
  const udhaar = total - paid;
  if (udhaar > 0 && !customerId) throw new LedgerError('udhaar_needs_customer');
  if (tendered != null && (!Number.isInteger(tendered) || tendered <= 0)) throw new LedgerError('bad_tendered', tendered);
  const split = upiPaid > 0;
  return {
    type: 'sale', customerId, lines: priced, subtotal, ...(discount > 0 ? { discount } : {}), total, paid, udhaar,
    ...((split || (via === 'upi' && paid > 0)) ? { via: 'upi' } : via === 'card' && paid > 0 ? { via: 'card' } : via === 'unknown' && paid > 0 ? { via: 'unknown' } : {}), ...(split ? { upiPaid } : {}),
    ...(tendered != null && paid > 0 ? { tendered, change: Math.max(tendered - paid, 0) } : {}),
  };
}

// A customer brings goods back: "Sunita ne 1 kilo chawal wapas kiya". The goods are valued at the
// item's price now, or at the rupees said (amount). refund 'udhaar' lowers that customer's balance
// (more than they owe is an advance, flagged like a payment); 'cash' means money was handed back.
// A walk-in (no customer) can only be refunded in cash.
export function quoteReturn(state, { customerId = null, lines = [], amount = null, refund = null }) {
  const { priced, subtotal: value } = priceSale(state, lines);
  if (amount != null && (!Number.isInteger(amount) || amount <= 0)) throw new LedgerError('bad_amount', amount);
  if (customerId && !findCustomer(state, customerId)) throw new LedgerError('unknown_customer', customerId);
  const mode = refund ?? (customerId ? null : 'cash');
  if (mode !== 'udhaar' && mode !== 'cash') throw new LedgerError('refund_needed');
  if (mode === 'udhaar' && !customerId) throw new LedgerError('udhaar_needs_customer');
  const paise = amount ?? value;
  if (!(paise > 0)) throw new LedgerError('bad_amount', paise);
  const advance = mode === 'udhaar' ? Math.max(0, paise - Math.max(balanceOf(state, customerId), 0)) : 0;
  return { type: 'return', customerId, lines: priced, value, amount: paise, refund: mode, ...(advance ? { advance } : {}) };
}

export function quotePayment(state, { customerId, amount, via }) {
  if (!findCustomer(state, customerId)) throw new LedgerError('unknown_customer', customerId);
  if (!Number.isInteger(amount) || amount <= 0) throw new LedgerError('bad_amount', amount);
  const owed = balanceOf(state, customerId);
  // Paying more than is owed is allowed (an advance) but flagged so the app can ask first.
  return { type: 'payment', customerId, amount, advance: Math.max(0, amount - Math.max(owed, 0)), ...(via === 'upi' || via === 'card' ? { via } : {}) };
}

// Udhaar with no goods named: "Sunita ka 50 udhaar likh do" (an old debt, or a loan).
export function quoteUdhaar(state, { customerId, amount }) {
  if (!findCustomer(state, customerId)) throw new LedgerError('unknown_customer', customerId);
  if (!Number.isInteger(amount) || amount <= 0) throw new LedgerError('bad_amount', amount);
  return { type: 'opening_balance', customerId, amount, added: true }; // added: said today, shown in the list
}

// The same sale at its original prices and discount with a different amount paid (no via:
// money that never came is not UPI). Used when an unpaid UPI sale becomes udhaar.
export function quoteSaleAt(sale, paid) {
  if (!Number.isInteger(paid) || paid < 0 || paid > sale.total) throw new LedgerError('bad_paid', paid);
  const udhaar = sale.total - paid;
  if (udhaar > 0 && !sale.customerId) throw new LedgerError('udhaar_needs_customer');
  return {
    type: 'sale', customerId: sale.customerId, lines: sale.lines.map((l) => ({ ...l })),
    ...(sale.subtotal != null ? { subtotal: sale.subtotal } : {}), ...(sale.discount > 0 ? { discount: sale.discount } : {}),
    total: sale.total, paid, udhaar,
  };
}

// Money that arrived by UPI, as a soundbox, a payment-app alert or a bank SMS reported it.
// It changes no balance by itself: reconcile.js matches it to the sales and payments.
export const ARRIVAL_SOURCES = ['soundbox', 'alert', 'sms', 'voice']; // voice: the owner said it came
export function quoteArrival({ amount, source, payer = null, ref = null, app = null }) {
  if (!Number.isInteger(amount) || amount <= 0) throw new LedgerError('bad_amount', amount);
  if (!ARRIVAL_SOURCES.includes(source)) throw new LedgerError('bad_source', source);
  return { type: 'upi_in', amount, source, ...(payer ? { payer } : {}), ...(ref ? { ref } : {}), ...(app ? { app } : {}) };
}

// A bank check was done (the day's bank SMS were read): after it, a UPI sale with
// no money behind it is "not received", not "waiting".
export const quoteBankCheck = () => ({ type: 'bank_check' });

export function quoteStockIn(state, { lines = [], cost = null }) {
  if (!lines.length) throw new LedgerError('no_items');
  const clean = lines.map((line) => {
    if (!findItem(state, line.itemId)) throw new LedgerError('unknown_item', line.itemId);
    if (!Number.isInteger(line.q) || line.q <= 0) throw new LedgerError('bad_quantity', line);
    if (line.cost != null && (!Number.isInteger(line.cost) || line.cost < 0)) throw new LedgerError('bad_cost', line.cost);
    return line.cost != null ? { itemId: line.itemId, q: line.q, cost: line.cost } : { itemId: line.itemId, q: line.q };
  });
  if (cost != null && (!Number.isInteger(cost) || cost < 0)) throw new LedgerError('bad_cost', cost);
  return { type: 'stock_in', lines: clean, cost };
}

// A shelf count: "gehu 30 kilo bacha hai". Stock is never overwritten: the difference from
// what the entries add up to is saved as an adjustment, so every correction stays visible.
export function quoteStockCount(state, { itemId, counted }) {
  if (!findItem(state, itemId)) throw new LedgerError('unknown_item', itemId);
  if (!Number.isInteger(counted) || counted < 0) throw new LedgerError('bad_quantity', counted);
  // Use the raw sum so counting an item that was sold before being counted lands on the exact count.
  const before = rawStockLevels(state).map.get(itemId) || 0;
  return { type: 'stock_adjust', itemId, q: counted - before, counted, before };
}

// ---------- writing: append only ----------

export function record(state, draft, { now = new Date(), heard = '' } = {}) {
  const [next, id] = nextId(state, 'e');
  const entry = { ...draft, id, at: now.toISOString(), heard };
  return { state: { ...next, entries: [...next.entries, entry] }, entry };
}

export function reverse(state, entryId, { now = new Date(), heard = '' } = {}) {
  const target = findEntry(state, entryId);
  if (!target || target.type === 'reversal') throw new LedgerError('cannot_reverse', entryId);
  if (isReversed(state, entryId)) throw new LedgerError('already_reversed', entryId);
  return record(state, { type: 'reversal', reverses: entryId }, { now, heard });
}

// The shop as if an entry were already cancelled, for showing a correction before it is
// saved ("sau nahi, dedh sau tha": the balance without the old 100). Nothing is saved.
export function withoutEntry(state, entryId) {
  try { return reverse(state, entryId).state; } catch { return state; }
}

// A correction cancels the old entry and records the new one, linked to it.
export function correct(state, oldId, draft, opts = {}) {
  const reversed = reverse(state, oldId, opts);
  return record(reversed.state, { ...draft, replaces: oldId }, opts);
}

// ---------- reading: everything is recalculated from entries ----------

function reversedIds(state) {
  const ids = new Set();
  for (const e of state.entries) if (e.type === 'reversal') ids.add(e.reverses);
  return ids;
}

export const isReversed = (state, id) => reversedIds(state).has(id);

export function activeEntries(state) {
  const reversed = reversedIds(state);
  return state.entries.filter((e) => e.type !== 'reversal' && !reversed.has(e.id));
}

export function balances(state) {
  const map = new Map(state.customers.map((c) => [c.id, 0]));
  const add = (id, paise) => map.set(id, (map.get(id) || 0) + paise);
  for (const e of activeEntries(state)) {
    if (e.type === 'opening_balance') add(e.customerId, e.amount);
    else if (e.type === 'sale' && e.customerId) add(e.customerId, e.udhaar);
    else if (e.type === 'payment') add(e.customerId, -e.amount);
    else if (e.type === 'return' && e.refund === 'udhaar' && e.customerId) add(e.customerId, -e.amount);
  }
  return map;
}

export const balanceOf = (state, customerId) => balances(state).get(customerId) || 0;

export function totalUdhaar(state) {
  let sum = 0;
  for (const paise of balances(state).values()) if (paise > 0) sum += paise;
  return sum;
}

function rawStockLevels(state) {
  const map = new Map(state.items.map((i) => [i.id, 0]));
  const counted = new Set();
  const add = (id, q) => map.set(id, (map.get(id) || 0) + q);
  for (const e of activeEntries(state)) {
    if (e.type === 'opening_stock') { counted.add(e.itemId); add(e.itemId, e.q); }
    else if (e.type === 'stock_in') e.lines.forEach((l) => { counted.add(l.itemId); add(l.itemId, l.q); });
    else if (e.type === 'stock_adjust') { counted.add(e.itemId); add(e.itemId, e.q); }
    else if (e.type === 'sale') e.lines.forEach((l) => add(l.itemId, -l.q));
    else if (e.type === 'return') e.lines.forEach((l) => add(l.itemId, l.q));
  }
  return { map, counted };
}

// Items with no opening_stock, stock_in or stock_adjust entry have no level (omitted from the map).
export function stockLevels(state) {
  const { map, counted } = rawStockLevels(state);
  const levels = new Map();
  for (const [id, q] of map) if (counted.has(id)) levels.set(id, q);
  return levels;
}

// The last price paid per unit of an item, from the newest stock entry that knows this item's
// cost (either a single-item delivery or a grouped entry carrying line.cost). A multi-item
// delivery with only one shared total cannot be split fairly, so it is skipped.
export function lastPurchase(state, itemId) {
  const active = activeEntries(state);
  for (let i = active.length - 1; i >= 0; i -= 1) {
    const e = active[i];
    if (e.type !== 'stock_in') continue;
    const line = e.lines.find((l) => l.itemId === itemId && l.q > 0);
    if (!line) continue;
    const total = line.cost > 0 ? line.cost : (e.lines.length === 1 && e.cost > 0 ? e.cost : 0);
    if (total > 0) return { perUnit: Math.round((total * Q) / line.q), at: e.at, entryId: e.id, supplier: e.supplier || null };
  }
  return null;
}

// The expiry date of the newest delivery of an item that had one ("2027-03-12"), or null.
export function latestExpiry(state, itemId) {
  const active = activeEntries(state);
  for (let i = active.length - 1; i >= 0; i -= 1) {
    const e = active[i];
    if (e.type === 'stock_in' && e.expiry && e.lines.some((l) => l.itemId === itemId)) return { expiry: e.expiry, supplier: e.supplier || null, at: e.at };
  }
  return null;
}

// Items at or below their reorder level, the emptiest first.
export function lowStock(state) {
  const levels = stockLevels(state);
  return state.items
    .filter((i) => levels.has(i.id) && levels.get(i.id) <= i.reorderAt * Q)
    .map((i) => ({ item: i, q: levels.get(i.id) }))
    .sort((a, b) => a.q / Math.max(a.item.reorderAt, 1) - b.q / Math.max(b.item.reorderAt, 1));
}

// How much to order to get back to twice the reorder level.
// Items a customer asked for that had run out ("not given", see shortages) are on the list too.
export function reorderList(state) {
  const list = lowStock(state).map(({ item, q }) => ({
    item,
    q,
    order: Math.max(item.reorderAt * 2 * Q - q, Q),
  }));
  const levels = stockLevels(state);
  for (const s of shortages(state)) {
    if (!s.item || list.some((x) => x.item.id === s.itemId)) continue;
    const q = levels.get(s.itemId) || 0;
    list.push({ item: s.item, q, order: Math.max(s.item.reorderAt * 2 * Q - q, Q), shortage: true });
  }
  return list;
}

export function isSameDay(iso, now) {
  const d = new Date(iso);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

// "Today's sales" is the value of goods sold today (after any discount), paid or on udhaar.
// Returns are their own number: they never reduce sales. A cash refund lowers cash.
export function dayStats(state, now = new Date()) {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return rangeStats(state, from, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime());
}

// The same numbers for any stretch of time [from, to) in milliseconds: a day, a week, a month.
// collected: udhaar paid back in that time (part of cash/upi/card already, kept apart for reports).
export function rangeStats(state, from, to) {
  const stats = { sales: 0, cash: 0, upi: 0, card: 0, newUdhaar: 0, saleCount: 0, paymentCount: 0, returns: 0, returnCount: 0, discounts: 0, unknown: 0, collected: 0 };
  for (const e of activeEntries(state)) {
    const t = new Date(e.at).getTime();
    if (!(t >= from && t < to)) continue;
    if (e.type === 'sale') {
      stats.sales += e.total;
      const upi = upiOf(e);
      stats.upi += upi;
      const card = e.via === 'card' ? e.paid : 0;
      const unknown = e.via === 'unknown' ? e.paid : 0; // how it was paid is not chosen yet
      stats.card += card;
      stats.unknown += unknown;
      stats.cash += e.paid - upi - card - unknown;
      stats.newUdhaar += e.udhaar;
      stats.discounts += e.discount || 0;
      stats.saleCount += 1;
    } else if (e.type === 'payment') {
      if (e.via === 'upi') stats.upi += e.amount; else if (e.via === 'card') stats.card += e.amount; else stats.cash += e.amount;
      stats.paymentCount += 1;
      stats.collected += e.amount;
    } else if (e.type === 'return') {
      stats.returns += e.amount;
      stats.returnCount += 1;
      if (e.refund === 'cash') stats.cash -= e.amount;
    } else if (e.type === 'opening_balance' && e.added) {
      stats.newUdhaar += e.amount;
    }
  }
  return stats;
}

// The time a period covers, as [from, to) in milliseconds: 'today', 'yesterday', 'week' (the last
// 7 days with today) or 'month' (this calendar month so far).
export function periodBounds(period = 'today', now = new Date()) {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const day = (n) => new Date(y, m, d + n).getTime();
  if (period === 'yesterday') return [day(-1), day(0)];
  if (period === 'week') return [day(-6), day(1)];
  if (period === 'month') return [new Date(y, m, 1).getTime(), day(1)];
  return [day(0), day(1)];
}

export function inPeriod(iso, period, now = new Date()) {
  const [from, to] = periodBounds(period, now);
  const t = new Date(iso).getTime();
  return t >= from && t < to;
}

// What sold best in a period (default today), by money.
export function topItems(state, now = new Date(), period = 'today') {
  const byItem = new Map();
  for (const e of activeEntries(state)) {
    if (e.type !== 'sale' || !inPeriod(e.at, period, now)) continue;
    for (const l of e.lines) byItem.set(l.itemId, (byItem.get(l.itemId) || 0) + l.amount);
  }
  return [...byItem.entries()]
    .map(([itemId, amount]) => ({ item: findItem(state, itemId), amount }))
    .sort((a, b) => b.amount - a.amount);
}

export function topDebtors(state) {
  return [...balances(state).entries()]
    .filter(([, paise]) => paise > 0)
    .map(([id, paise]) => ({ customer: findCustomer(state, id), paise }))
    .sort((a, b) => b.paise - a.paise);
}

// ---------- udhaar age, limits, shortages, recount ----------

const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
// Whole calendar days from an entry's time to now (0 = today).
export const daysSince = (iso, now = new Date()) => Math.max(0, Math.round((dayStart(now) - dayStart(new Date(iso))) / 86_400_000));

// Days since the oldest udhaar that is still unpaid, or null when the customer owes nothing.
// Payments (and udhaar-refunded returns) pay the oldest udhaar first: first in, first out.
export function udhaarAge(state, customerId, now = new Date()) {
  const adds = [];
  let paidOff = 0;
  activeEntries(state).forEach((e, index) => {
    if (e.customerId !== customerId) return;
    if (e.type === 'opening_balance') adds.push({ at: e.at, amount: e.amount, index });
    else if (e.type === 'sale' && e.udhaar > 0) adds.push({ at: e.at, amount: e.udhaar, index });
    else if (e.type === 'payment') paidOff += e.amount;
    else if (e.type === 'return' && e.refund === 'udhaar') paidOff += e.amount;
  });
  adds.sort((a, b) => new Date(a.at) - new Date(b.at) || a.index - b.index);
  for (const a of adds) {
    if (paidOff >= a.amount) { paidOff -= a.amount; continue; }
    return daysSince(a.at, now);
  }
  return null;
}

// Everyone who owes, the longest-waiting first: [{ customer, paise, days }].
export function debtorsByAge(state, now = new Date()) {
  return topDebtors(state)
    .map((d) => ({ ...d, days: udhaarAge(state, d.customer.id, now) ?? 0 }))
    .sort((a, b) => b.days - a.days || b.paise - a.paise);
}

// New udhaar given in a period (goods on credit, and udhaar said by voice): { amount, count }.
export function udhaarGiven(state, period = 'today', now = new Date()) {
  let amount = 0;
  let count = 0;
  for (const e of activeEntries(state)) {
    if (!inPeriod(e.at, period, now)) continue;
    const given = e.type === 'sale' ? e.udhaar : e.type === 'opening_balance' && e.added ? e.amount : 0;
    if (given > 0) { amount += given; count += 1; }
  }
  return { amount, count };
}

// A credit limit for a customer ("Ramesh ki limit 500 rakho"): the newest one counts. null = no limit.
export const quoteLimit = (state, { customerId, amount }) => {
  if (!findCustomer(state, customerId)) throw new LedgerError('unknown_customer', customerId);
  if (!Number.isInteger(amount) || amount <= 0) throw new LedgerError('bad_amount', amount);
  return { type: 'limit', customerId, amount };
};

export function limitOf(state, customerId) {
  let limit = null;
  for (const e of activeEntries(state)) if (e.type === 'limit' && e.customerId === customerId) limit = e.amount;
  return limit;
}

// "Not given": something a customer asked for that had run out. It moves no money and no stock.
export function quoteShortage(state, { itemIds, customerId = null }) {
  const ids = [...new Set(itemIds || [])];
  if (!ids.length) throw new LedgerError('no_items');
  for (const id of ids) if (!findItem(state, id)) throw new LedgerError('unknown_item', id);
  if (customerId && !findCustomer(state, customerId)) throw new LedgerError('unknown_customer', customerId);
  return { type: 'shortage', itemIds: ids, customerId: customerId || null };
}

// Items asked for that ran out, the most recent first: [{ itemId, item, at, customerId, entryId, times }].
// An item drops off once new stock of it arrives after the last time it was asked for.
export function shortages(state) {
  const active = activeEntries(state);
  const byItem = new Map();
  active.forEach((e, index) => {
    if (e.type !== 'shortage') return;
    for (const itemId of e.itemIds) {
      byItem.set(itemId, { itemId, item: findItem(state, itemId), at: e.at, customerId: e.customerId || null, entryId: e.id, times: (byItem.get(itemId)?.times || 0) + 1, index });
    }
  });
  return [...byItem.values()]
    .filter((s) => !active.some((e, index) => index > s.index && e.type === 'stock_in' && e.lines.some((l) => l.itemId === s.itemId)))
    .sort((a, b) => b.index - a.index)
    .map(({ index, ...rest }) => rest);
}

// Items whose stock went below zero: more was sold than the app has on record, so the shelf
// needs counting. [{ item, q }], the most below zero first.
export function needsRecount(state) {
  const levels = stockLevels(state);
  return state.items
    .filter((i) => levels.has(i.id) && levels.get(i.id) < 0)
    .map((i) => ({ item: i, q: levels.get(i.id) }))
    .sort((a, b) => a.q - b.q);
}

// A sale saved without a payment word (via 'unknown') gets its way chosen later: 'cash', 'upi'
// or 'udhaar' (needs a customer). It is a correction: the old entry stays visible.
export function setHowPaid(state, entryId, mode, { customerId = null, now = new Date(), heard = '' } = {}) {
  const e = findEntry(state, entryId);
  if (!e || e.type !== 'sale' || isReversed(state, entryId)) throw new LedgerError('cannot_change', entryId);
  if (e.via !== 'unknown') throw new LedgerError('not_unknown', entryId);
  if (!['cash', 'upi', 'udhaar'].includes(mode)) throw new LedgerError('bad_mode', mode);
  const who = customerId ?? e.customerId ?? null;
  if (who && !findCustomer(state, who)) throw new LedgerError('unknown_customer', who);
  if (mode === 'udhaar' && !who) throw new LedgerError('udhaar_needs_customer');
  const draft = quoteSaleAt({ ...e, customerId: who }, mode === 'udhaar' ? 0 : e.total);
  return correct(state, entryId, mode === 'upi' ? { ...draft, via: 'upi' } : draft, { now, heard });
}

// Entries shown to the shopkeeper: no opening entries and no bare reversals,
// but reversed entries stay visible (struck through) so nothing silently disappears.
export function visibleEntries(state, { customerId = null, limit = Infinity } = {}) {
  const reversed = reversedIds(state);
  const list = [];
  for (let i = state.entries.length - 1; i >= 0 && list.length < limit; i -= 1) {
    const e = state.entries[i];
    if (e.type === 'reversal' || e.type === 'upi_link' || (e.type.startsWith('opening') && !e.added)) continue;
    if (customerId && e.customerId !== customerId) continue;
    list.push({ entry: e, reversed: reversed.has(e.id) });
  }
  return list;
}

// The most recent entry that "pichla galat hai" can fix.
export function lastCorrectable(state, { customerId = null } = {}) {
  const reversed = reversedIds(state);
  for (let i = state.entries.length - 1; i >= 0; i -= 1) {
    const e = state.entries[i];
    if (customerId && e.customerId !== customerId) continue;
    // Udhaar said by voice today ("Sunita ka 50 udhaar likh do") is the last entry too, so
    // "pichla galat" undoes it; balances brought in from an old khata (not added) are not.
    if (['sale', 'payment', 'return', 'stock_in', 'opening_balance'].includes(e.type) && !reversed.has(e.id) && (e.type !== 'opening_balance' || e.added)) return e;
  }
  return null;
}

// Has this item ever been counted or delivered? An item with no stock record at all (just added, or the
// shop never entered its stock) has nothing to warn about when it is sold.
export function hasStockRecord(state, itemId) {
  return activeEntries(state).some((e) => (e.type === 'opening_stock' || e.type === 'stock_adjust') ? e.itemId === itemId
    : e.type === 'stock_in' && e.lines.some((l) => l.itemId === itemId));
}

// The AI fallback, on the app side. Pure functions, tested in Node.
//
//   aiContext(state)        -> what the server sends Gemini: the shop's customers and items, by id
//   fromAi(answer, state)   -> a parse result the conversation can start from, or null
//
// Nothing from the AI is trusted as is: every id must exist in this shop, quantities
// must be positive, and money is only ever "how much was paid". Prices, totals and
// balances are always worked out by ledger.js, and the entry is read back before "haan".
import { toQuantity } from './parser.js';

export function aiContext(state) {
  return {
    customers: state.customers.map((c) => ({ id: c.id, name: c.name, local: c.nameLocal || '' })),
    items: state.items.map((i) => ({
      id: i.id,
      unit: i.unit,
      names: [...new Set([i.names?.roman, i.names?.en, i.names?.hi, i.names?.mr, ...(i.aliases || [])].filter(Boolean))].slice(0, 8),
    })),
  };
}

const positive = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;
const paise = (rupees) => Math.round(rupees * 100);

export function fromAi(answer, state, lang = 'hi') {
  if (!answer || typeof answer !== 'object') return null;
  const intent = answer.intent;
  if (!['sale', 'payment', 'udhaar_add', 'stock_in', 'ask_balance'].includes(intent)) return null;
  const customer = answer.customerId && state.customers.some((c) => c.id === answer.customerId)
    ? { status: 'matched', id: answer.customerId } : null;
  const lines = [];
  for (const l of Array.isArray(answer.lines) ? answer.lines : []) {
    const item = state.items.find((i) => i.id === l?.itemId);
    if (!item) return null; // an id we don't know: don't guess, say "didn't understand"
    if (positive(l.quantity)) lines.push({ itemId: item.id, spoken: '', q: toQuantity(l.quantity, l.unit || null, item), amount: null });
    else if (positive(l.rupees)) lines.push({ itemId: item.id, spoken: '', q: null, amount: paise(l.rupees) });
    else lines.push({ itemId: item.id, spoken: '', q: null, amount: null });
  }
  const p = {
    intent, lang, langSure: false, text: '', customer, lines, paidMode: null, paid: null, amount: null, cost: null,
    correction: null, missing: [], via: answer.via === 'upi' ? 'upi' : null, supplier: null, ai: true,
  };
  if (intent === 'sale' || intent === 'stock_in') {
    if (!lines.length) return null;
    if (lines.some((l) => l.q !== null && l.q <= 0)) return null;
  }
  if (intent === 'sale') {
    if (answer.paid === 'all') p.paidMode = 'all';
    else if (answer.paid === 'none') { p.paidMode = 'none'; p.paid = 0; }
    else if (answer.paid === 'amount' && positive(answer.paidRupees)) { p.paidMode = 'amount'; p.paid = paise(answer.paidRupees); }
  }
  if (intent === 'payment' || intent === 'udhaar_add') {
    if (!customer) return null;
    p.amount = positive(answer.amountRupees) ? paise(answer.amountRupees) : null;
  }
  if (intent === 'ask_balance' && !customer) return null;
  return p;
}

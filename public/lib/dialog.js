// The conversation: what the shopkeeper said -> one short question, a read-back,
// or an answer. Pure functions, no browser code, so every flow is tested in Node.
//
//   respond(state, pending, text) -> { state, pending, say, saved?, cancelled?, show? }
//   and, for the app to act on: action 'remind' + remind { customerId, balance, days } (open WhatsApp),
//   action 'show_customer' + customerId (open that khata), action 'bank_check' (as before)
//
// `pending` is null when nothing is in progress. Otherwise it is either
//   { kind: 'ask', slot, req, questions, question }  waiting for one missing thing, or
//   { kind: 'confirm', req, draft, questions }        waiting for "haan" / "nahi".
// `req` is everything known so far about the entry. Nothing is saved until "haan".

import * as L from './ledger.js';
import { parseUtterance, DIMENSION, isBareNumber, saysPrice, saysQuantity, saysNewCustomer, saysNone, paidWords, saysDiscount, parseYesNo, pickCustomer, parseAmountAnswer, parseQuantityAnswer, parseItemAnswer, toQuantity, hasNumber, isNewName, meansEveryone, localFormOf, parseDiscount, parseRefundAnswer } from './parser.js';
import { tokenize, phoneticKey, tidyName } from './text.js';
import { replies } from './replies.js';
import { money, qty, itemName, personName, UNIT_LABEL, dateOf, daysUntil } from './format.js';
import { findCommonItem, KNOWN_ITEMS } from './catalog.js';
import { reconcile } from './reconcile.js';
import { addArrival } from './payments.js';

const COMMON_BY_KEY = new Map(KNOWN_ITEMS.map((c) => [c.key, c]));

// "चीनी कितने किलो?": the unit carries the grammar, so no item needs a gender.
const askQuantity = (R, item, lang) => R.askQuantity(itemName(item, lang), UNIT_LABEL[item?.unit]?.[lang]);

export const MAX_QUESTIONS = 2;
// No single entry in a kirana is worth more than this (10 lakh rupees, in paise). A bigger
// number is a misheard digit string ("100000000"), never something to save.
export const MAX_ENTRY = 100_000_000;
const CANCEL = new Set(['cancel', 'radd', 'rehne', 'rahne', 'chhodo', 'chodo', 'chod', 'band', 'stop', 'jaane'].map(phoneticKey));

const result = (state, pending, say, extra = {}) => ({ state, pending, say, ...extra });
const itemOf = (state, id) => L.findItem(state, id);
// A customer's name in the reply language: Devanagari in Hindi and Marathi, Latin in English.
const nameOf = (state, id, lang) => personName(L.findCustomer(state, id), lang);
// A customer not saved yet (new, or not found): keep the Devanagari that was heard.
const spokenName = (customer, lang) => (lang !== 'en' && customer.local) || customer.name;
const rupees = (paise) => paise / 100;

// lang: the language on screen. lock: true when the shopkeeper picked a fixed
// language (हिं / मरा / EN); then every reply uses it. Without a lock (Auto),
// the reply follows the language that was spoken.
// The outcome's `langSure` says whether the sentence clearly showed its language.
export function respond(state, pending, text, { now = new Date(), lang = 'hi', lock = false } = {}) {
  const heard = String(text || '').trim();
  if (!pending) {
    const p = parseUtterance(heard, state);
    const replyLang = lock || !p.langSure ? lang : p.lang;
    return { lang: replyLang, langSure: p.langSure, ...start(state, heard, now, replyLang, p) };
  }
  // A whole new request while a read-back waits ("Sunita ka kitna baaki?", "Sunita ka 50 udhaar
  // likh do", "bank check karo"): drop the unsaved card and answer the new one. Fixing the card
  // ("nahi, teen", "300 diye", "Mehta ne liya") still goes to the card.
  if (pending.kind === 'confirm') {
    const fresh = parseUtterance(heard, state);
    const fresher = ['udhaar_add', 'bank_check', 'help', 'unsupported', 'upi_arrival', 'ask_unpaid_upi', 'ask_upi', 'remind', 'show_khata', 'set_limit', 'not_given'].includes(fresh.intent)
      || (fresh.intent.startsWith('ask_') && fresh.intent !== 'ask_price')
      || (fresh.intent === 'sale' && pending.req.intent !== 'sale' && fresh.lines.length > 0 && (pending.req.intent !== 'return' || fresh.lines.some((l) => l.itemId)))
      || (fresh.intent === 'return' && pending.req.intent !== 'return');
    if (fresher) return respond(state, null, heard, { now, lang, lock });
  }
  // "कितने पैसे दिए?" answered with a whole new entry for someone else ("Meena ne 3 biscuit
  // liye, 20 PhonePe se"): that is a new sentence; never read its numbers as this answer.
  if (pending.req && ['ask', 'confirm'].includes(pending.kind)) {
    const fresh = parseUtterance(heard, state);
    const other = fresh.customer?.status === 'matched' && pending.req.customer?.status === 'matched' && fresh.customer.id !== pending.req.customer.id;
    // A fix starts with "nahi"/"actually" ("nahi nahi Ramesh Yadav ne, aadha kilo"): that stays a fix.
    const fixing = /^\s*(nahi|nahin|nai|nahi\.|no|nako|actually|नहीं|नही|नाही|नको)\b/i.test(heard) || /^\s*(नहीं|नही|नाही|नको)/.test(heard);
    const named = fresh.lines.some((l) => l.itemId || l.spoken) || (fresh.intent === 'payment' && fresh.amount != null);
    const whole = ['sale', 'return', 'payment', 'udhaar_add'].includes(fresh.intent) && named;
    if (other && whole && !fixing) return respond(state, null, heard, { now, lang, lock });
  }
  const R = replies(pending.req.lang);
  const out = tokenize(heard).some((t) => CANCEL.has(t.key))
    ? result(state, null, R.cancelled, { cancelled: true })
    : pending.kind === 'ask' ? answer(state, pending, heard, now) : confirmTurn(state, pending, heard, now);
  return { lang: pending.req.lang, langSure: false, ...out };
}

// A sentence the AI read (see ai.js): it goes through exactly the same questions,
// pricing and read-back as any other, marked so the read-back says the AI understood it.
export function respondParsed(state, heard, p, { now = new Date(), lang = 'hi' } = {}) {
  return { lang, langSure: false, ...start(state, String(heard || '').trim(), now, lang, { ...p, lang }) };
}

// ---------- a new sentence ----------

function start(state, heard, now, lang, p) {
  const R = replies(lang);
  const base = { ai: Boolean(p.ai), payAll: Boolean(p.payAll), udhaarAmount: p.udhaarAmount ?? null, billTotal: p.billTotal ?? null, intent: p.intent, customer: p.customer, lines: p.lines.map((l) => ({ ...l })), paidMode: p.paidMode, paid: p.paid, amount: p.amount, cost: p.cost, supplier: p.supplier || null, via: p.via || null, expiry: null, heard, lang,
    discount: p.discount ?? null, discountMode: p.discountMode ?? null, discountPercent: p.discountPercent ?? null, upiPaid: p.upiPaid ?? null, cashPaid: p.cashPaid ?? null, refund: p.refund ?? null,
    tendered: p.tendered ?? null, period: p.period ?? null };

  // Two people in one sentence: never put one person's goods or money on another.
  if (p.multiple && (p.intent === 'sale' || p.intent === 'payment' || p.intent === 'return')) {
    const names = p.multiple.map((m) => (m.ids.length === 1 ? nameOf(state, m.ids[0], lang) : nameOf(state, m.ids[0], lang).split(' ')[0]));
    return result(state, null, R.oneAtATime(names));
  }

  switch (p.intent) {
    case 'sale':
    case 'return':
    case 'udhaar_add':
    case 'payment':
    case 'stock_in':
    case 'set_price':
    case 'stock_count':
    case 'ask_balance':
    case 'remind':
    case 'show_khata':
    case 'ask_udhaar_age':
    case 'set_limit':
    case 'not_given':
      return advance(state, base, 0, now);
    case 'note_given':
      // The note belongs to a sale card; with none open there is nothing to attach it to.
      return result(state, null, R.noteNoSale);
    case 'correct_last':
      return startCorrection(state, base, now);
    case 'ask_not_in_list': {
      const known = COMMON_BY_KEY.get(p.itemKey);
      return result(state, null, R.notInList(known.names[lang] || known.names.en));
    }
    case 'ask_expiry': {
      // One item: its expiry. No item: everything in stock that expires within 30 days (or has).
      const levels = L.stockLevels(state);
      if (p.lines.length) {
        const said = p.lines.map((l) => {
          const item = itemOf(state, l.itemId);
          const ex = L.latestExpiry(state, item.id);
          return ex ? R.expiryOf(itemName(item, lang), dateOf(ex.expiry, lang), daysUntil(ex.expiry, now)) : R.noExpiry(itemName(item, lang));
        });
        return result(state, null, said.join(' '), { show: { view: 'stock' } });
      }
      const soon = state.items
        .map((item) => ({ item, ex: L.latestExpiry(state, item.id) }))
        .filter(({ item, ex }) => ex && levels.get(item.id) > 0 && daysUntil(ex.expiry, now) <= 30)
        .sort((a, b) => a.ex.expiry.localeCompare(b.ex.expiry))
        .map(({ item, ex }) => `${itemName(item, lang)} ${dateOf(ex.expiry, lang)}`).join(', ');
      return result(state, null, R.expiringSoon(soon), { show: { view: 'stock' } });
    }
    case 'ask_cost': {
      // Purchase price, selling price and margin, per unit, for each item asked about.
      const said = p.lines.map((l) => {
        const item = itemOf(state, l.itemId);
        const unit = UNIT_LABEL[item.unit][lang];
        const last = L.lastPurchase(state, item.id);
        if (!last) return R.noCost(itemName(item, lang), money(item.price), unit);
        const margin = item.price - last.perUnit;
        return R.cost(itemName(item, lang), money(last.perUnit), money(item.price), unit, money(Math.abs(margin)), margin >= 0, last.supplier);
      });
      return result(state, null, said.join(' '), { show: { view: 'stock' } });
    }
    case 'ask_udhaar_given': {
      const given = L.udhaarGiven(state, p.period, now);
      return result(state, null, R.udhaarGiven(p.period, money(given.amount), given.count), { show: { view: 'customers' } });
    }
    case 'ask_profit':
      return profitAnswer(state, lang, p.period || 'today', now);
    case 'unsupported':
      return result(state, null, { return: R.noReturns, discount: R.noDiscount, profit: R.noProfit, bill: R.noBill }[p.reason] || R.notUnderstood);
    case 'help':
      return result(state, null, R.help);
    case 'bank_check':
      // The app runs the check and asks about each payment that never came.
      return result(state, null, '', { action: 'bank_check' });
    case 'ask_upi':
    case 'ask_unpaid_upi': {
      const truth = reconcile(state);
      const stuck = [...truth.rows.values()].filter((r) => r.status === 'waiting' || r.status === 'missing');
      if (p.intent === 'ask_upi') return result(state, null, R.upiToday(money(truth.totals.verifiedAmount), money(stuck.reduce((a, r) => a + r.amount, 0)), stuck.length), { show: { view: 'home' } });
      const list = stuck.slice(0, 6).map((r) => `${r.customerId ? nameOf(state, r.customerId, lang) : R.walkIn} ${money(r.amount)}`).join(', ');
      return result(state, null, R.unpaidUpi(stuck.length, list), { show: { view: 'home' } });
    }
    case 'upi_arrival': {
      if (!(p.amount > 0) || p.amount > MAX_ENTRY) return result(state, null, R.tooBig);
      const out = addArrival(state, { amount: p.amount, source: 'voice' }, { now });
      const who = out.matched?.customerId ? nameOf(out.state, out.matched.customerId, lang) : '';
      return result(out.state, null, out.matched ? R.paymentArrived(who, money(p.amount)) : R.paymentNoSale(money(p.amount)), { saved: out.entry });
    }
    case 'ask_today':
      return result(state, null, R.today(stats(state, now)), { show: { view: 'today' } });
    case 'ask_period': {
      // Each calendar day in the period, summed.
      const [from, to] = L.periodBounds(p.period, now);
      const days = [];
      for (let d = new Date(from); d.getTime() < to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) days.push(d);
      const sum = days.map((d) => L.dayStats(state, d))
        .reduce((a, s) => ({ sales: a.sales + s.sales, count: a.count + s.saleCount, udhaar: a.udhaar + s.newUdhaar }), { sales: 0, count: 0, udhaar: 0 });
      return result(state, null, R.period(p.period, money(sum.sales), sum.count, money(sum.udhaar)), { show: { view: 'today' } });
    }
    case 'ask_day_summary':
      return result(state, null, R.daySummary(stats(state, now)), { show: { view: 'today' } });
    case 'ask_low_stock': {
      const list = L.lowStock(state).map(({ item, q }) => `${itemName(item, lang)} ${qty(q, item.unit, lang)}`).join(', ');
      return result(state, null, R.lowStock(list), { show: { view: 'stock' } });
    }
    case 'ask_reorder': {
      const list = L.reorderList(state).map(({ item, order }) => `${itemName(item, lang)} ${qty(order, item.unit, lang)}`).join(', ');
      return result(state, null, R.reorder(list), { show: { view: 'stock' } });
    }
    case 'ask_stock': {
      const levels = L.stockLevels(state);
      if (p.lines.length) {
        // "cheeni kitni bachi hai": the exact amount for each item asked about.
        const items = p.lines.map((l) => itemOf(state, l.itemId));
        const said = items.map((item) => {
          const have = levels.get(item.id);
          return have == null
            ? R.stockNotCounted(itemName(item, lang))
            : R.stockItem(itemName(item, lang), qty(have, item.unit, lang), have <= item.reorderAt * L.Q);
        });
        return result(state, null, said.join(' '), { show: { view: 'stock' } });
      }
      // "stock batao": a short summary aloud; the full list is on the Stock tab.
      const low = L.lowStock(state).map(({ item, q }) => `${itemName(item, lang)} ${qty(q, item.unit, lang)}`).join(', ');
      return result(state, null, R.stockAll(state.items.length, low), { show: { view: 'stock' } });
    }
    case 'ask_top_item': {
      const period = p.period || 'today';
      if (period !== 'today') {
        // The best three of the period, biggest first.
        const list = L.topItems(state, now, period).slice(0, 3).map((x) => `${itemName(x.item, lang)} ${money(x.amount)}`).join(', ');
        return result(state, null, R.topItemsFor(period, list), { show: { view: 'today' } });
      }
      const top = L.topItems(state, now)[0];
      return result(state, null, top ? R.topItem(itemName(top.item, lang), money(top.amount)) : R.topItem(null), { show: { view: 'today' } });
    }
    case 'ask_debtors':
      return debtorsAnswer(state, lang, now);
    case 'ask_top_debtor': {
      const top = L.topDebtors(state)[0];
      return result(state, null, top ? R.topDebtor(personName(top.customer, lang), money(top.paise)) : R.topDebtor(null), { show: { view: 'customers', customerId: top?.customer.id } });
    }
    case 'ask_price': {
      const item = itemOf(state, p.lines[0].itemId);
      return result(state, null, R.price(itemName(item, lang), money(item.price), UNIT_LABEL[item.unit][lang]));
    }
    default:
      return result(state, null, R.notUnderstood, { notUnderstood: true });
  }
}

// "Who owes money?": everyone with udhaar, biggest first. Up to six names are
// read out; the full list is on the Customers tab.
const SPOKEN_NAMES = 6;
function debtorsAnswer(state, lang, now = new Date()) {
  const R = replies(lang);
  const debtors = L.debtorsByAge(state, now); // the longest-waiting first
  if (!debtors.length) return result(state, null, R.topDebtor(null), { show: { view: 'customers' } });
  const list = debtors.slice(0, SPOKEN_NAMES)
    .map((d) => (lang === 'en' ? `${personName(d.customer, lang)} ₹${money(d.paise)} (${R.ageTag(d.days)})` : `${personName(d.customer, lang)} ${money(d.paise)} (${R.ageTag(d.days)})`))
    .join(', ');
  const rest = Math.max(debtors.length - SPOKEN_NAMES, 0);
  return result(state, null, R.debtors(debtors.length, list, rest, money(L.totalUdhaar(state))), { show: { view: 'customers' } });
}

function stats(state, now) {
  const s = L.dayStats(state, now);
  const truth = reconcile(state);
  const t = truth.totals;
  // A sale with no way chosen that a UPI of the same amount settled counts as UPI.
  let settled = 0;
  for (const [id, row] of truth.rows) if (row.unknown && row.sources.length && L.isSameDay(L.findEntry(state, id).at, now)) settled += row.amount;
  const upi = (s.upi || 0) + settled;
  return { ...s, returns: money(s.returns || 0), sales: money(s.sales), cash: money(s.cash), newUdhaar: money(s.newUdhaar), upi: money(upi),
    unknown: money(Math.max((s.unknown || 0) - settled, 0)),
    upiOk: money(t.verifiedAmount), upiStuck: money(t.waitingAmount + t.missingAmount), hasUpi: upi > 0 };
}

// "aaj kitna munafa hua": profit on the sold items that have a purchase price (the newest delivery
// of that item alone). Items without one are counted and left out; with none at all it is refused.
function profitAnswer(state, lang, period, now) {
  const R = replies(lang);
  let profit = 0;
  const priced = new Set();
  const unpriced = new Set();
  let sales = 0;
  for (const e of L.activeEntries(state)) {
    if (e.type !== 'sale' || !L.inPeriod(e.at, period, now)) continue;
    sales += 1;
    for (const l of e.lines) {
      const cost = L.lastPurchase(state, l.itemId);
      if (!cost) { unpriced.add(l.itemId); continue; }
      priced.add(l.itemId);
      // A discount on the bill is shared over its lines.
      const revenue = e.subtotal > 0 && e.total !== e.subtotal ? Math.round((l.amount * e.total) / e.subtotal) : l.amount;
      profit += revenue - Math.round((l.q * cost.perUnit) / L.Q);
    }
  }
  if (!sales) return result(state, null, R.noSalesIn(period), { show: { view: 'today' } });
  if (!priced.size) return result(state, null, R.noProfit);
  return result(state, null, R.profit(period, money(Math.abs(profit)), profit < 0, [...unpriced].filter((id) => !priced.has(id)).length), { show: { view: 'today' } });
}

// A customer's facts: what they owe, and for how long (days since the oldest unpaid udhaar).
// remind -> action 'remind' (the app opens WhatsApp); show_khata -> action 'show_customer'.
function customerFacts(state, req, now) {
  const R = replies(req.lang);
  const id = req.customer.id;
  const name = nameOf(state, id, req.lang);
  const bal = L.balanceOf(state, id);
  const days = L.udhaarAge(state, id, now) ?? 0;
  const kind = bal > 0 ? 'owes' : bal < 0 ? 'advance' : 'clear';
  const show = { view: 'customers', customerId: id };
  if (req.intent === 'remind') {
    if (bal <= 0) return result(state, null, R.nothingToRemind(name), { show });
    return result(state, null, R.remind(name, money(bal), days), { action: 'remind', remind: { customerId: id, balance: bal, days }, show });
  }
  if (req.intent === 'show_khata') return result(state, null, R.khata(name, money(Math.abs(bal)), days, kind), { action: 'show_customer', customerId: id, show });
  return result(state, null, R.udhaarAge(name, money(Math.abs(bal)), days, kind), { show });
}

// "Ramesh ne cheeni maangi par khatam thi": nothing is sold and no money moves. The shortage is written
// at once (no "haan": there is no money to get wrong) and joins the order list. If that customer owes,
// the reminder is offered too (action 'remind').
function notGiven(state, req, now) {
  const R = replies(req.lang);
  const itemIds = [...new Set((req.lines || []).map((l) => l.itemId).filter(Boolean))];
  if (!itemIds.length) return result(state, null, R.notUnderstood, { notUnderstood: true });
  const customerId = req.customer?.status === 'matched' ? req.customer.id : null;
  const res = L.record(state, L.quoteShortage(state, { itemIds, customerId }), { now, heard: req.heard });
  const names = itemIds.map((id) => itemName(itemOf(state, id), req.lang)).join(', ');
  const bal = customerId ? L.balanceOf(res.state, customerId) : 0;
  const out = { saved: res.entry };
  let say = R.notGiven(names);
  if (customerId && bal > 0) {
    const days = L.udhaarAge(res.state, customerId, now) ?? 0;
    say = `${say} ${R.notGivenOwes(nameOf(res.state, customerId, req.lang), money(bal), days)}`;
    Object.assign(out, { action: 'remind', remind: { customerId, balance: bal, days }, show: { view: 'customers', customerId } });
  }
  return result(res.state, null, say, out);
}

// ---------- move an entry forward: ask the next missing thing, or read it back ----------

// "gahoo" heard for गहू: name a common item properly in the reply.
const heardItem = (spoken, lang) => findCommonItem(spoken)?.names[lang] || spoken;

// An item that is not in the list yet: ask its price, then add it with the entry (after
// "haan"), with all its names if it is a common item. g and ml become kg and litre.
const newItemUnit = (line) => findCommonItem(line.spoken)?.unit || { g: 'kg', ml: 'litre', dozen: 'piece' }[line.unit] || line.unit || 'piece';
const isOrphan = (l) => !l.itemId && !l.newItem;

function newItemLine(req, i, price) {
  const line = req.lines[i];
  const known = findCommonItem(line.spoken);
  const unit = newItemUnit(line);
  const local = localFormOf(req.heard || '', line.spoken);
  const newItem = known
    ? { key: known.key, names: { ...known.names }, aliases: [...new Set([...known.aliases, line.spoken])], unit, price }
    : { key: line.spoken.replace(/\s+/g, '_'), names: { hi: local || tidyName(line.spoken), mr: local || tidyName(line.spoken), en: tidyName(line.spoken), roman: line.spoken }, aliases: [line.spoken], unit, price };
  const q = line.q == null ? null : toQuantity(line.q / L.Q, line.unit, { unit });
  return { newItem, q, amount: line.q == null ? line.amount : null };
}

function advance(state, req, questions, now) {
  const R = replies(req.lang);
  const ask = (slot, question, extra = {}) => {
    if (questions >= MAX_QUESTIONS) return giveUp(state, req);
    return result(state, { kind: 'ask', slot, req, questions: questions + 1, question, ...extra }, question);
  };

  if (req.customer?.status === 'ambiguous') {
    const names = req.customer.ids.map((id) => nameOf(state, id, req.lang));
    const question = req.customer.asNew ? R.askWhichOrNew(names, spokenName(req.customer.asNew, req.lang)) : R.askWhich(names);
    return ask('customer_choice', question, { candidates: req.customer.ids });
  }

  if (req.intent === 'remind' || req.intent === 'show_khata' || req.intent === 'ask_udhaar_age') {
    if (!req.customer) return ask('customer', R.askWhose);
    if (req.customer.status === 'new') return result(state, null, R.noSuchCustomer(spokenName(req.customer, req.lang)));
    return customerFacts(state, req, now);
  }
  if (req.intent === 'not_given') return notGiven(state, req, now);

  if (req.intent === 'ask_balance') {
    if (!req.customer) return ask('customer', R.askWhose);
    if (req.customer.status === 'new') return result(state, null, R.noSuchCustomer(spokenName(req.customer, req.lang)));
    const id = req.customer.id;
    return result(state, null, R.balance(nameOf(state, id, req.lang), rupees(L.balanceOf(state, id))), { show: { view: 'customers', customerId: id } });
  }

  if (req.intent === 'return' && req.customer?.status === 'new') return result(state, null, R.noSuchCustomer(spokenName(req.customer, req.lang)));

  if (req.intent === 'sale' || req.intent === 'return') {
    const orphan = req.lines.findIndex(isOrphan);
    if (orphan >= 0) {
      if (req.lines[orphan].spoken) {
        const unit = UNIT_LABEL[newItemUnit(req.lines[orphan])][req.lang];
        return ask('new_item_price', R.askNewItemPrice(heardItem(req.lines[orphan].spoken, req.lang), unit), { lineIndex: orphan });
      }
      return ask('item', R.askItem, { lineIndex: orphan });
    }
    const noQty = req.lines.findIndex((l) => l.q == null && l.amount == null);
    if (noQty >= 0) return ask('quantity', askQuantity(R, itemOf(state, req.lines[noQty].itemId), req.lang), { lineIndex: noQty });
  }
  if (req.intent === 'return') {
    // Money back needs a way: off udhaar, or in cash. A walk-in has no udhaar, so it is cash.
    if (!req.refund) {
      if (!req.customer) req = { ...req, refund: 'cash' };
      else return ask('refund', R.askRefund);
    }
  } else if (req.intent === 'sale') {
    if (req.discountMode === 'ask' && !req.discount) return ask('discount', R.askDiscount);
    if (!req.paidMode) {
      // Udhaar needs a name. With no customer named and nothing said about how it was paid, the money
      // is taken as paid but the way (cash, UPI, udhaar) is left to choose later: never guessed as cash.
      if (!req.customer) req = { ...req, paidMode: 'all', via: 'unknown' };
      else return ask('paid', R.askPaid);
    }
  } else if (req.intent === 'payment') {
    if (!req.customer) return ask('customer', R.askWhoPaid);
    if (req.customer.status === 'new') return result(state, null, R.noSuchCustomer(spokenName(req.customer, req.lang)));
    // "poora udhaar chuka diya": everything they owe.
    if (req.amount == null && req.payAll && L.balanceOf(state, req.customer.id) > 0) req = { ...req, amount: L.balanceOf(state, req.customer.id) };
    if (req.amount == null) return ask('amount', R.askAmount);
  } else if (req.intent === 'stock_in') {
    if (!req.lines.length) return ask('stock_lines', R.askStockLines);
    const orphan = req.lines.findIndex(isOrphan);
    if (orphan >= 0) {
      if (req.lines[orphan].spoken) {
        const unit = UNIT_LABEL[newItemUnit(req.lines[orphan])][req.lang];
        return ask('new_item_price', R.askNewItemPrice(heardItem(req.lines[orphan].spoken, req.lang), unit), { lineIndex: orphan });
      }
      return ask('item', R.askItem, { lineIndex: orphan });
    }
    const noQty = req.lines.findIndex((l) => l.q == null);
    if (noQty >= 0) return ask('quantity', askQuantity(R, itemOf(state, req.lines[noQty].itemId), req.lang), { lineIndex: noQty });
  } else if (req.intent === 'set_price') {
    if (req.amount == null) return ask('amount', R.askNewPrice);
  } else if (req.intent === 'set_limit') {
    if (!req.customer) return ask('customer', R.askWhose);
    if (req.customer.status === 'new') return result(state, null, R.noSuchCustomer(spokenName(req.customer, req.lang)));
    if (req.amount == null) return ask('amount', R.askLimit);
  } else if (req.intent === 'udhaar_add') {
    if (req.customer.status === 'new') return result(state, null, R.noSuchCustomer(spokenName(req.customer, req.lang)));
    if (req.amount == null) return ask('amount', R.askAmount);
  }

  let built;
  try {
    // A correction is shown against the shop without the old entry.
    built = buildDraft(req.correctionOf ? L.withoutEntry(state, req.correctionOf) : state, req);
  } catch (err) {
    if (err.code === 'paid_more_than_total') return ask('paid', R.paidTooMuch(money(err.detail.paid), money(err.detail.total)));
    if (err.code === 'udhaar_needs_customer') return ask('customer', R.askUdhaarName);
    if (err.code === 'discount_too_big') return ask('discount', R.discountTooMuch(money(err.detail.discount), money(err.detail.subtotal)));
    if (err.code === 'discount_unknown') return ask('discount', R.askDiscount);
    // Any other refusal from the books (a 0 or an impossible amount): say so, never crash.
    if (err instanceof L.LedgerError) return result(state, null, R.notUnderstood);
    throw err;
  }
  req = built.req || req;
  if ([built.draft.total, built.draft.amount, built.draft.cost, built.draft.paid, built.draft.subtotal].some((v) => v > MAX_ENTRY)) return result(state, null, R.tooBig);
  // A shelf count that matches the app: nothing to save.
  if (built.draft.type === 'stock_adjust' && built.draft.q === 0) {
    const item = itemOf(state, built.draft.itemId);
    return result(state, null, R.stockSame(itemName(item, req.lang), qty(built.draft.counted, item.unit, req.lang)), { show: { view: 'stock' } });
  }
  const body = readBack(built.state, req, built.draft);
  const said = `${req.correctionOf ? R.correction(body) : body} ${R.confirm}`;
  return result(state, { kind: 'confirm', req, draft: built.draft, questions: 0 }, req.ai ? `${R.aiHeard} ${said}` : said);
}

// Price the entry. A new customer is added to a copy of the shop only, so
// nothing exists for real until the shopkeeper says "haan".
export function buildDraft(state, req) {
  let s = state;
  let customerId = null;
  if (req.customer?.status === 'matched') customerId = req.customer.id;
  else if (req.customer?.status === 'new') {
    const added = L.addCustomer(s, { name: req.customer.name, nameLocal: req.customer.local || '' });
    s = added.state;
    customerId = added.id;
  }
  if (req.intent === 'remove') return { state: s, draft: null };
  // A new item is added to this copy of the shop too, so it is real only after "haan".
  const reqLines = (req.lines || []).map((l) => {
    if (l.itemId || !l.newItem) return l;
    const added = L.addItem(s, l.newItem);
    s = added.state;
    return { ...l, itemId: added.id };
  });
  if (req.intent === 'sale') {
    // A price said for the goods ("ek kilo atta 40 rupaye mein") sets that line's rate.
    let lines = reqLines.map((l) => (l.q == null ? { itemId: l.itemId, amount: l.amount }
      : l.priceSaid && l.amount ? { itemId: l.itemId, q: l.q, amount: l.amount } : { itemId: l.itemId, q: l.q }));
    // "rice and a soap, hundred rupees total": the bill said wins over the list prices, shared
    // over the lines by their list price (the last line takes the rounding).
    if (req.billTotal > 0 && lines.length > 1 && lines.every((l) => l.q != null && l.amount == null)) {
      const listed = L.priceSale(s, lines).priced.map((l) => l.amount);
      const sum = listed.reduce((a, b) => a + b, 0);
      if (sum > 0 && sum !== req.billTotal) {
        let left = req.billTotal;
        const shared = lines.map((l, i) => {
          const amount = i === lines.length - 1 ? left : Math.round((listed[i] * req.billTotal) / sum);
          left -= amount;
          return { ...l, amount };
        });
        if (shared.every((l) => l.amount > 0)) lines = shared;
      }
    }
    let r = req;
    const subtotal = L.priceSale(s, lines).subtotal;
    // "chhoot de di, 40 hi liye": the discount is what is left of the bill after the 40.
    if (r.discountMode === 'toPaid') {
      if (!(r.paidMode === 'amount' && r.paid < subtotal)) throw new L.LedgerError('discount_unknown');
      r = { ...r, discount: subtotal - r.paid, discountMode: null, paidMode: 'all', paid: null };
    }
    if (r.discountMode === 'percent' && r.discountPercent) r = { ...r, discount: Math.round((subtotal * r.discountPercent) / 100), discountMode: null };
    const discount = r.discount || 0;
    const net = subtotal - discount;
    // "40 cash, baaki UPI": the UPI part is whatever the cash did not cover.
    if (r.cashPaid != null) r = { ...r, upiPaid: Math.max(net - r.cashPaid, 0), cashPaid: null, paidMode: 'all' };
    let paid = r.paidMode === 'all' ? 'all' : r.paidMode === 'none' ? 0 : r.paid;
    // "500 ka note diya" and nothing else about paying: the note paid, up to the bill.
    if (r.paidMode === 'tendered') paid = r.tendered >= net ? 'all' : r.tendered;
    // "50 udhaar, baaki cash": paid = the bill (after any discount) minus what goes on udhaar.
    if (r.paidMode === 'except') {
      // "tel diya, 250 ka, udhaar mein": more udhaar than the bill means the amount was the bill.
      if (r.udhaarAmount > net && lines.length === 1 && !reqLines[0].priceSaid && !discount) {
        lines[0] = { ...lines[0], amount: r.udhaarAmount };
        paid = 0;
      } else paid = Math.max(net - r.udhaarAmount, 0);
    }
    let upiPaid = r.upiPaid;
    if (upiPaid != null && (paid === 'all' || paid === net) && upiPaid > net) upiPaid = net; // "rest cash": never more than the bill
    return { state: s, req: r, draft: L.quoteSale(s, { customerId, lines, paid, via: r.via, discount, upiPaid, tendered: r.tendered ?? null }) };
  }
  if (req.intent === 'return') {
    const lines = reqLines.map((l) => ({ itemId: l.itemId, q: l.q }));
    return { state: s, draft: L.quoteReturn(s, { customerId, lines, amount: req.amount, refund: req.refund }) };
  }
  if (req.intent === 'payment') return { state: s, draft: L.quotePayment(s, { customerId, amount: req.amount, via: req.via }) };
  if (req.intent === 'udhaar_add') return { state: s, draft: L.quoteUdhaar(s, { customerId, amount: req.amount }) };
  if (req.intent === 'set_limit') return { state: s, draft: L.quoteLimit(s, { customerId, amount: req.amount }) };
  if (req.intent === 'stock_in') {
    const draft = L.quoteStockIn(s, { lines: reqLines.map((l) => ({ itemId: l.itemId, q: l.q })), cost: req.cost });
    // Who it came from, and when it expires: kept with the delivery (shopkeepers asked for both).
    return { state: s, draft: { ...draft, ...(req.supplier ? { supplier: req.supplier } : {}), ...(req.expiry ? { expiry: req.expiry } : {}) } };
  }
  if (req.intent === 'set_price') {
    const item = itemOf(s, reqLines[0]?.itemId);
    if (!item) throw new L.LedgerError('unknown_item');
    if (!Number.isInteger(req.amount) || req.amount <= 0) throw new L.LedgerError('bad_price', req.amount);
    return { state: s, draft: { type: 'set_price', itemId: item.id, price: req.amount, before: item.price } };
  }
  if (req.intent === 'stock_count') return { state: s, draft: L.quoteStockCount(s, { itemId: reqLines[0].itemId, counted: reqLines[0].q }) };
  throw new L.LedgerError('cannot_build', req.intent);
}

function lineText(state, lines, lang) {
  return lines.map((l) => {
    const item = itemOf(state, l.itemId);
    return `${itemName(item, lang)} ${qty(l.q, item.unit, lang)}`;
  }).join(', ');
}

function readBack(s, req, draft) {
  const R = replies(req.lang);
  const added = (req.lines || []).filter((l) => !l.itemId && l.newItem)
    .map((l) => `${R.newItem(itemName({ names: l.newItem.names }, req.lang), money(l.newItem.price), UNIT_LABEL[l.newItem.unit][req.lang])} `).join('');
  return added + readBackBody(s, req, draft);
}

function readBackBody(s, req, draft) {
  const R = replies(req.lang);
  if (draft.type === 'sale') {
    // Selling more than the app thinks is on the shelf: still allowed (the count may be
    // off), but said out loud so a misheard quantity is caught before "haan".
    const levels = L.stockLevels(s);
    const checked = draft.lines.map((l) => ({ item: itemOf(s, l.itemId), q: l.q, have: levels.get(l.itemId) }));
    // An item at 0 (or below) that has a stock count on record is "not in stock, write it anyway?"; one with no
    // count at all (new, or never counted) has nothing to warn about.
    const none = checked.filter((x) => x.have != null && x.have <= 0);
    const short = checked.filter((x) => x.have != null && x.have > 0 && x.q > x.have);
    const warn = [...none.map((x) => R.noStock(itemName(x.item, req.lang))),
      ...short.map((x) => R.moreThanStock(itemName(x.item, req.lang), qty(Math.max(x.have, 0), x.item.unit, req.lang)))].join(' ');
    // A new udhaar that takes the customer past their credit limit.
    let over = '';
    if (draft.customerId && draft.udhaar > 0) {
      const limit = L.limitOf(s, draft.customerId);
      const after = L.balanceOf(s, draft.customerId) + draft.udhaar;
      if (limit != null && after > limit) over = R.overLimit(nameOf(s, draft.customerId, req.lang), money(limit), money(after));
    }
    const body = R.sale({
      name: draft.customerId ? nameOf(s, draft.customerId, req.lang) : '',
      newName: req.customer?.status === 'new' ? spokenName(req.customer, req.lang) : '',
      lines: lineText(s, draft.lines, req.lang),
      total: money(draft.total), paid: money(draft.paid), udhaar: money(draft.udhaar),
      subtotal: money(draft.subtotal), discount: money(draft.discount || 0),
      split: draft.upiPaid > 0 && draft.upiPaid < draft.paid ? { upi: money(draft.upiPaid), cash: money(draft.paid - draft.upiPaid) } : null,
      raw: { paid: draft.paid, udhaar: draft.udhaar, discount: draft.discount || 0 },
      cash: !draft.customerId && req.via !== 'upi' && !draft.upiPaid && draft.via !== 'unknown',
      upi: req.via === 'upi',
      unknown: draft.via === 'unknown',
    });
    // The note handed over: what goes back to the customer.
    return `${warn ? `${warn} ` : ''}${over ? `${over} ` : ''}${body}${draft.change > 0 ? ` ${R.changeDue(money(draft.change))}` : ''}`;
  }
  if (draft.type === 'return') {
    const owed = draft.customerId ? L.balanceOf(s, draft.customerId) : 0;
    return R.returnBack({
      name: draft.customerId ? nameOf(s, draft.customerId, req.lang) : '', lines: lineText(s, draft.lines, req.lang), amount: money(draft.amount), refund: draft.refund,
      after: money(owed - draft.amount), owed: money(Math.max(owed, 0)), advance: draft.advance ? money(draft.advance) : '',
    });
  }
  if (draft.type === 'payment') {
    const owed = L.balanceOf(s, draft.customerId);
    return R.payment({
      name: nameOf(s, draft.customerId, req.lang), amount: money(draft.amount), after: money(owed - draft.amount),
      owed: money(Math.max(owed, 0)), advance: draft.advance ? money(draft.advance) : '',
    });
  }
  if (draft.type === 'opening_balance') {
    return R.udhaarAdd(nameOf(s, draft.customerId, req.lang), money(draft.amount), money(L.balanceOf(s, draft.customerId) + draft.amount));
  }
  if (draft.type === 'limit') {
    const before = L.limitOf(s, draft.customerId);
    return R.limitSet(nameOf(s, draft.customerId, req.lang), money(draft.amount), before ? money(before) : '');
  }
  if (draft.type === 'set_price') {
    const item = itemOf(s, draft.itemId);
    return R.newPrice(itemName(item, req.lang), money(draft.price), money(draft.before), UNIT_LABEL[item.unit][req.lang]);
  }
  if (draft.type === 'stock_adjust') {
    const item = itemOf(s, draft.itemId);
    const q = (v) => qty(v, item.unit, req.lang);
    return R.stockCount(itemName(item, req.lang), q(draft.counted), q(draft.before), q(Math.abs(draft.q)), draft.q > 0);
  }
  return R.stock({
    lines: lineText(s, draft.lines, req.lang), cost: draft.cost ? money(draft.cost) : '',
    supplier: draft.supplier || '', expiry: draft.expiry ? dateOf(draft.expiry, req.lang) : '',
  });
}

// Too many questions. An entry falls back to the editable card; a question has
// nothing to save, so it just says it did not understand and stops.
function giveUp(state, req) {
  if (req.intent.startsWith('ask_')) return result(state, null, replies(req.lang).notUnderstood, { notUnderstood: true });
  return toCard(state, req);
}

function toCard(state, req) {
  let draft = null;
  const view = req.correctionOf ? L.withoutEntry(state, req.correctionOf) : state;
  try { draft = buildDraft(view, req).draft; } catch { /* incomplete: the card shows what is missing */ }
  return result(state, { kind: 'confirm', req, draft, questions: 0, card: true }, replies(req.lang).tooManyQuestions, { card: true });
}

// ---------- answers to one question ----------

// Details said along with an answer, beyond the question asked.
function withExtras(state, req, heard) {
  let next = req;
  // The answer is read as a whole sentence, so each number keeps one role: in
  // "पौने दो किलो, सौ दिए बाकी उधार" the 1.75 is the quantity and the 100 is paid.
  const p = parseUtterance(heard, state);
  if (['sale', 'payment', 'udhaar_add'].includes(req.intent)) {
    const c = p.customer;
    const same = req.customer?.status === 'matched' && req.customer.id === c?.id;
    if (c?.status === 'matched' && !same) next = { ...next, customer: c };
  }
  // "pachas diye aur ek namak bhi": goods added with the answer join the sale.
  if (req.intent === 'sale') {
    const added = p.lines.filter((l) => l.itemId && l.q != null && !next.lines.some((x) => x.itemId === l.itemId));
    if (added.length) next = { ...next, lines: [...next.lines, ...added.map((l) => ({ ...l }))], billTotal: null };
  }
  if (req.intent === 'sale' && next.paidMode == null) {
    const w = paidWords(heard);
    if (p.intent === 'sale' && p.paidMode) {
      next = { ...next, paidMode: p.paidMode, paid: p.paid ?? null, udhaarAmount: p.udhaarAmount ?? next.udhaarAmount, via: p.via ?? w.via ?? next.via };
    } else if (w.mode === 'all') next = { ...next, paidMode: 'all', paid: null, via: w.via ?? next.via };
    else if (w.mode === 'none') next = { ...next, paidMode: 'none', paid: 0 };
  }
  // "one twenty, by UPI": how a payment came in.
  if (req.intent === 'payment' && next.via !== 'upi' && paidWords(heard).via === 'upi') next = { ...next, via: 'upi' };
  return next;
}

// "500 ka note diya" said at a sale: the customer handed over that note. With no amount paid said, the
// note paid (up to the bill); an unknown way of paying becomes cash.
function withNote(req, tendered) {
  const paidMode = !req.paidMode || req.paidMode === 'none' ? 'tendered' : req.paidMode;
  return { ...req, tendered, paidMode, paid: paidMode === 'tendered' ? null : req.paid, via: req.via === 'unknown' ? null : req.via };
}

function setLine(req, index, patch) {
  return { ...req, lines: req.lines.map((l, i) => (i === index ? { ...l, ...patch } : l)) };
}

function answer(state, pending, heard, now) {
  const { req, slot } = pending;
  const R = replies(req.lang);
  let next = null;

  if (slot === 'customer_choice') {
    const id = pickCustomer(heard, state, pending.candidates);
    // "naya" on its own takes the name that was offered as new.
    const fresh = id ? null : saysNewCustomer(heard) ?? (req.customer?.asNew && saysNone(heard) ? req.customer.asNew : null);
    if (id) next = { ...req, customer: { status: 'matched', id } };
    else if (fresh) next = { ...req, customer: { status: 'new', ...fresh } };
  } else if (slot === 'customer') {
    // "Whose balance?" answered with "sabka" / "सगळ्यांचे": give the whole list.
    if (req.intent === 'ask_balance' && meansEveryone(heard)) return debtorsAnswer(state, req.lang, now);
    const p = parseUtterance(heard, state);
    if (p.customer?.status === 'matched' || p.customer?.status === 'ambiguous') next = { ...req, customer: p.customer };
    else {
      const fresh = isNewName(heard);
      if (fresh) next = { ...req, customer: { status: 'new', ...fresh } };
    }
  } else if (slot === 'quantity') {
    const q = parseQuantityAnswer(heard, itemOf(state, req.lines[pending.lineIndex].itemId));
    if (q) next = setLine(req, pending.lineIndex, { q, amount: null });
  } else if (slot === 'item') {
    const itemId = parseItemAnswer(heard, state);
    if (itemId) {
      const line = req.lines[pending.lineIndex];
      const q = line.q == null ? null : toQuantity(line.q / L.Q, line.unit, itemOf(state, itemId));
      next = setLine(req, pending.lineIndex, { itemId, q });
    }
  } else if (slot === 'paid' && parseUtterance(heard, state).tendered != null) {
    // "500 ka note diya": the note paid; the change is worked out from the bill.
    next = withNote(req, parseUtterance(heard, state).tendered);
  } else if (slot === 'paid' && saysQuantity(heard, state)) {
    // "nahi nahi, 3 kilo", "नाही, दोन ब्रेड": a fix to the quantity, not ₹3 paid. The question
    // is asked again unless the answer also said how it was paid.
    const fixed = applyDetails(state, req, heard);
    if (fixed.req) next = fixed.req;
  } else if (slot === 'paid') {
    const a = parseAmountAnswer(heard);
    if (a === 'all') next = { ...req, paidMode: 'all', via: paidWords(heard).via ?? req.via };
    else if (a === 0) next = { ...req, paidMode: 'none', paid: 0 };
    else if (typeof a === 'number') next = { ...req, paidMode: 'amount', paid: a };
  } else if (slot === 'discount') {
    const a = parseAmountAnswer(heard);
    if (typeof a === 'number' && a > 0) next = { ...req, discount: a, discountMode: null };
    else if (a === 0) next = { ...req, discount: null, discountMode: null };
  } else if (slot === 'refund') {
    const refund = parseRefundAnswer(heard);
    if (refund) next = { ...req, refund };
  } else if (slot === 'amount') {
    const a = parseAmountAnswer(heard);
    if (typeof a === 'number' && a > 0) next = { ...req, amount: a };
  } else if (slot === 'new_item_price') {
    const price = parseAmountAnswer(heard);
    if (typeof price === 'number' && price > 0) next = setLine(req, pending.lineIndex, newItemLine(req, pending.lineIndex, price));
  } else if (slot === 'stock_lines') {
    // "bees kilo cheeni, 800 rupaye": the items that came, and what they cost if said.
    const p = parseUtterance(heard, state);
    if (p.lines.length) next = { ...req, lines: p.lines.map((l) => ({ ...l })), cost: p.cost ?? p.paid ?? req.cost };
  } else if (slot === 'which_line') {
    const itemId = parseItemAnswer(heard, state);
    const index = req.lines.findIndex((l) => l.itemId === itemId);
    if (index >= 0) next = setLine(req, index, { q: toQuantity(pending.detail.q / L.Q, pending.detail.unit, itemOf(state, itemId)), amount: null });
  } else if (slot === 'fix') {
    const fixed = applyDetails(state, req, heard);
    if (fixed.req) next = fixed.req;
  }

  // The answer fills the question asked; a customer named again and cash / UPI / udhaar
  // said with it fix the rest: "nahi nahi Ramesh Yadav ne, aadha kilo", "do litre, udhaar".
  if (['quantity', 'item', 'paid', 'amount'].includes(slot)) {
    const extra = withExtras(state, next ?? req, heard);
    if (extra !== (next ?? req)) next = extra;
  }
  if (next) return advance(state, next, pending.questions, now);
  if (pending.questions >= MAX_QUESTIONS) return giveUp(state, req);
  return result(state, { ...pending, questions: pending.questions + 1 }, `${R.notUnderstood} ${pending.question}`);
}

// An entry filled in on a form (the Stock tab's "stock arrived"): it goes through the
// same checks and read-back card as speech, so it is saved only after Save.
export function startEntry(state, req, now = new Date()) {
  return advance(state, req, 0, now);
}

// ---------- "haan" / "nahi" / a correction ----------

function confirmTurn(state, pending, heard, now) {
  const R = replies(pending.req.lang);
  const yn = parseYesNo(heard);
  if (yn.answer === 'yes' && !yn.hasDetails) {
    if (!pending.draft && pending.req.intent !== 'remove') return result(state, pending, R.tooManyQuestions, { card: true });
    // The shopkeeper just said "nahi": a "haan" now is not a yes to the card they rejected.
    if (pending.rejected) {
      const base = pending.req.correctionOf ? L.withoutEntry(state, pending.req.correctionOf) : state;
      const preview = pending.req.intent === 'remove' ? state : buildDraft(base, pending.req).state;
      return result(state, { ...pending, rejected: false }, `${readBack(preview, pending.req, pending.draft)} ${R.confirm}`);
    }
    return commit(state, pending, now);
  }

  // A discount said while a card waits goes on the card, never into money paid.
  const disc = parseDiscount(heard, state);
  if (disc.said) {
    if (pending.req.intent !== 'sale') return result(state, pending, R.noDiscount);
    return advance(state, disc.paise > 0 ? { ...pending.req, discount: disc.paise, discountMode: null } : { ...pending.req, discountMode: 'ask' }, 0, now);
  }
  if (pending.req.intent !== 'remove') {
    const fixed = applyDetails(state, pending.req, heard);
    if (fixed.req) return advance(state, fixed.req, 0, now);
    if (fixed.ask) {
      return result(state, { kind: 'ask', slot: 'which_line', req: pending.req, detail: fixed.ask, questions: 1, question: R.askWhichLine }, R.askWhichLine);
    }
  }

  if (yn.answer === 'no') {
    if (pending.rejected || pending.req.intent === 'remove') return result(state, null, R.cancelled, { cancelled: true });
    return result(state, { ...pending, rejected: true }, R.whatToFix);
  }
  if (pending.questions >= 1) return result(state, { ...pending, idle: true }, R.keepUnsaved);
  return result(state, { ...pending, questions: pending.questions + 1 }, R.askYesNo);
}

// Apply "teen kilo", "cheeni teen kilo thi", "300 diye", "nahi, Mehta" to an entry being read back.
export function applyDetails(state, req, text) {
  const p = parseUtterance(text, state);
  // A note handed over at the card: "100 ka note diya", "500 ka note diya, baaki wapas kiya".
  if (p.tendered != null && req.intent === 'sale' && !p.lines.length) {
    const next = withNote(req, p.tendered);
    if (p.customer?.status === 'matched') next.customer = p.customer;
    return { req: next };
  }
  const lines = p.intent === 'correct_last' ? p.correction.lines : p.lines;
  let amount = p.intent === 'correct_last' ? p.correction.paid : (p.paid ?? p.amount ?? p.cost);
  let bareNumber = null;
  if (amount == null && !lines.length && hasNumber(text)) {
    const a = parseAmountAnswer(text);
    if (typeof a === 'number' && a > 0) { amount = a; bareNumber = a; }
  }
  // "nahi, teen" on a one-item sale: the number is the quantity, in that item's unit.
  // Money is said with a money word ("300 diye", "300 rupaye").
  if (bareNumber != null && bareNumber <= 5000 && isBareNumber(text) && (req.intent === 'sale' || req.intent === 'return') && (req.lines || []).length === 1 && !p.paidMode) {
    const item = itemOf(state, req.lines[0].itemId);
    if (item) {
      return { req: { ...req, lines: [{ ...req.lines[0], q: toQuantity(bareNumber / 100, null, item), amount: null, priceSaid: false }] } };
    }
  }
  // "nahi, price 50 hai", "daam 50 tha": the rate for this sale's one item, not money paid.
  if (amount != null && saysPrice(text) && req.intent === 'sale' && (req.lines || []).length === 1 && req.lines[0].q != null) {
    const l = req.lines[0];
    return { req: { ...req, lines: [{ ...l, amount: Math.round((amount * l.q) / L.Q), priceSaid: true }] } };
  }
  // "nahi, cash", "udhaar likho", "UPI se": how it was paid.
  // ("cash nahi, udhaar" is udhaar: a word ruled out does not count.)
  if (req.intent === 'sale' && !lines.length && amount == null && !p.customer) {
    const w = paidWords(text);
    if (w.mode === 'all') return { req: { ...req, paidMode: 'all', paid: null, via: w.via } };
    if (w.mode === 'none') return { req: { ...req, paidMode: 'none', paid: 0, via: null } };
  }
  // "nahi, udhaar se", "cash do": how a return is refunded.
  if (req.intent === 'return' && !lines.length && amount == null && !p.customer) {
    const refund = parseRefundAnswer(text);
    if (refund) return { req: { ...req, refund } };
  }
  // "nahi, Mehta", "Sunita ke naam", "Mehta ne liya": the entry is for someone else.
  // Chrome can hear one name as another (मेहता as मीना), so the name must be fixable by voice.
  let customer = null;
  if (req.intent === 'sale' || req.intent === 'payment' || req.intent === 'return') {
    const fresh = p.customer ? null : isNewName(text);
    customer = p.customer ?? (fresh ? { status: 'new', ...fresh } : null);
  }
  if (!lines.length && amount == null && !customer) return {};

  let next = { ...req, lines: (req.lines || []).map((l) => ({ ...l })) };
  if (customer) next.customer = customer;
  // A bill said for the old goods no longer holds once the goods change.
  if (lines.length) next.billTotal = null;
  for (const l of lines) {
    if (l.itemId) {
      const index = next.lines.findIndex((x) => x.itemId === l.itemId);
      if (index >= 0) next.lines[index] = { ...next.lines[index], q: l.q ?? next.lines[index].q, amount: l.q != null ? null : l.amount ?? next.lines[index].amount };
      else if (req.intent !== 'payment') next.lines.push({ ...l });
    } else if (l.q != null) {
      const fits = next.lines.map((x, i) => [x, i]).filter(([x]) => !l.unit || DIMENSION[itemOf(state, x.itemId)?.unit] === DIMENSION[l.unit]);
      const target = next.lines.length === 1 ? 0 : fits.length === 1 ? fits[0][1] : -1;
      if (target < 0) return { ask: l };
      const item = itemOf(state, next.lines[target].itemId);
      next.lines[target] = { ...next.lines[target], q: toQuantity(l.q / L.Q, l.unit, item), amount: null };
    }
  }
  // "nahi, do litre, udhaar": the quantity and how it was paid, from one answer.
  if (req.intent === 'sale' && amount == null && lines.length) {
    const w = paidWords(text);
    if (w.mode === 'all') next = { ...next, paidMode: 'all', paid: null, via: w.via };
    else if (w.mode === 'none') next = { ...next, paidMode: 'none', paid: 0, via: null };
  }
  if (amount != null) {
    if (req.intent === 'sale') next = amount === 0 ? { ...next, paidMode: 'none', paid: 0 } : { ...next, paidMode: 'amount', paid: amount };
    else if (req.intent === 'payment' || req.intent === 'udhaar_add') next.amount = amount;
    else if (req.intent === 'stock_in') next.cost = amount;
    else if (req.intent === 'set_price' || req.intent === 'return') next.amount = amount;
  }
  return { req: next };
}

// ---------- fixing the last saved entry ----------

function entryToReq(state, e) {
  const customer = e.customerId ? { status: 'matched', id: e.customerId } : null;
  if (e.type === 'sale') {
    const paidMode = e.udhaar === 0 ? 'all' : e.paid === 0 ? 'none' : 'amount';
    return { intent: 'sale', customer, lines: e.lines.map((l) => ({ itemId: l.itemId, q: l.q, amount: null })), paidMode, paid: e.paid, via: e.via, discount: e.discount ?? null, upiPaid: e.upiPaid ?? null, tendered: e.tendered ?? null };
  }
  if (e.type === 'return') return { intent: 'return', customer, lines: e.lines.map((l) => ({ itemId: l.itemId, q: l.q, amount: null })), amount: e.amount, refund: e.refund };
  if (e.type === 'payment') return { intent: 'payment', customer, amount: e.amount, lines: [], via: e.via };
  if (e.type === 'opening_balance') return { intent: 'udhaar_add', customer, amount: e.amount, lines: [] };
  return { intent: 'stock_in', customer: null, lines: e.lines.map((l) => ({ itemId: l.itemId, q: l.q })), cost: e.cost };
}

export function summarise(state, entry, lang) {
  const who = entry.customerId ? nameOf(state, entry.customerId, lang) : '';
  if (entry.type === 'payment' || entry.type === 'opening_balance') return `${who}, ${money(entry.amount)}`;
  const what = lineText(state, entry.lines, lang);
  if (entry.type === 'return') return `${who ? `${who}, ` : ''}${what}, ${money(entry.amount)}`;
  return entry.type === 'sale' ? `${who ? `${who}, ` : ''}${what}, ${money(entry.total)}` : what;
}

function startCorrection(state, base, now) {
  const R = replies(base.lang);
  // "Sunita ka pichla udhaar hata do": that customer's last entry, never someone else's.
  const named = base.customer?.status === 'matched' ? base.customer.id : null;
  const last = L.lastCorrectable(state, { customerId: named });
  if (!last) return result(state, null, R.nothingToFix);
  const p = parseUtterance(base.heard, state);
  if (p.correction?.remove) {
    const req = { intent: 'remove', entryId: last.id, lang: base.lang, heard: base.heard, lines: [] };
    return result(state, { kind: 'confirm', req, draft: null, questions: 0 }, R.remove(summarise(state, last, base.lang)));
  }
  const req = { ...entryToReq(state, last), lang: base.lang, heard: base.heard, correctionOf: last.id };
  const fixed = applyDetails(state, req, base.heard);
  if (fixed.ask) return result(state, { kind: 'ask', slot: 'which_line', req, detail: fixed.ask, questions: 1, question: R.askWhichLine }, R.askWhichLine);
  if (!fixed.req) return result(state, { kind: 'ask', slot: 'fix', req, questions: 1, question: R.whatToFix }, R.whatToFix);
  return advance(state, fixed.req, 0, now);
}

// ---------- saving ----------

export function commit(state, pending, now = new Date()) {
  const { req } = pending;
  const R = replies(req.lang);
  if (req.intent === 'remove') {
    const res = L.reverse(state, req.entryId, { now, heard: req.heard });
    return result(res.state, null, R.removed, { saved: res.entry });
  }
  const built = buildDraft(state, req); // priced again against the shop as it is now (L.correct reverses the old entry itself)
  if (built.draft.type === 'set_price') {
    const next = L.setItemPrice(built.state, built.draft.itemId, built.draft.price).state;
    const item = itemOf(next, built.draft.itemId);
    return result(next, null, R.priceSaved(itemName(item, req.lang), money(built.draft.price), UNIT_LABEL[item.unit][req.lang]), { saved: built.draft });
  }
  const res = req.correctionOf
    ? L.correct(built.state, req.correctionOf, built.draft, { now, heard: req.heard })
    : L.record(built.state, built.draft, { now, heard: req.heard });
  const id = res.entry.customerId;
  if (res.entry.type === 'limit') return result(res.state, null, R.limitSaved(nameOf(res.state, id, req.lang), money(res.entry.amount)), { saved: res.entry, show: { view: 'customers', customerId: id } });
  if (res.entry.type === 'return') {
    const who = id ? nameOf(res.state, id, req.lang) : '';
    return result(res.state, null, R.returnSaved(res.entry.refund, who, id ? money(L.balanceOf(res.state, id)) : '', money(res.entry.amount)), { saved: res.entry, show: id ? { view: 'customers', customerId: id } : null });
  }
  const say = id ? `${R.saved} ${R.balance(nameOf(res.state, id, req.lang), rupees(L.balanceOf(res.state, id)))}` : R.saved;
  return result(res.state, null, say, { saved: res.entry, show: id ? { view: 'customers', customerId: id } : null });
}

// The card was edited by hand: price it again.
export function refresh(state, pending) {
  try {
    const view = pending.req.correctionOf ? L.withoutEntry(state, pending.req.correctionOf) : state;
    return { ...pending, draft: buildDraft(view, pending.req).draft, error: null };
  } catch (err) {
    return { ...pending, draft: null, error: err.code || 'error' };
  }
}

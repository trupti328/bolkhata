// The full khata on the laptop: every entry ever (filter by period, kind, name),
// every customer with their whole history, and all the stock. Read-only:
// entries are made by voice on the phone. Plain functions from state to HTML.
import * as L from './lib/ledger.js';
import { rupee, qty, itemName, personName, placeName, timeOf, dayOf, dateOf, daysUntil, UNIT_LABEL } from './lib/format.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const V = {
  hi: {
    nav: { today: 'आज', khata: 'पूरा खाता', customers: 'ग्राहक', stock: 'सामान' },
    periods: { today: 'आज', yesterday: 'कल', week: '7 दिन', month: '30 दिन', all: 'सब' },
    kinds: { all: 'सब', sale: 'बिक्री', payment: 'जमा', udhaar: 'उधार', upi: 'UPI' },
    search: 'नाम या सामान खोजें', searchPeople: 'ग्राहक खोजें', searchGoods: 'सामान खोजें', entries: (n) => `${n} एंट्री`, none: 'इसमें कोई एंट्री नहीं',
    sum: { sales: 'बिक्री', cash: 'नकद मिला', upi: 'UPI मिला', upiStuck: 'UPI अटका', udhaar: 'उधार दिया', paid: 'जमा मिला' },
    col: { when: 'समय', who: 'ग्राहक', what: 'क्या', total: 'कुल', paid: 'मिले', udhaar: 'उधार', upi: 'UPI', said: 'बोला गया' },
    kind: { sale: 'बिक्री', return: 'वापसी', payment: 'जमा', opening_balance: 'उधार जोड़ा', stock_in: 'माल आया', stock_adjust: 'गिनती', upi_in: 'UPI आया', bank_check: 'बैंक चेक', limit: 'उधार लिमिट', shortage: 'नहीं दिया' },
    cash: 'नकद ग्राहक', reversed: 'हटाई गई', dayTotal: 'दिन की बिक्री',
    people: { name: 'नाम', area: 'इलाका', phone: 'फ़ोन', balance: 'बाकी', last: 'आखिरी एंट्री', count: 'एंट्री', total: 'कुल उधार', pick: 'किसी ग्राहक को चुनिए, उनका पूरा हिसाब यहाँ दिखेगा', advance: 'जमा ज़्यादा', clear: 'कुछ बाकी नहीं' },
    goods: { item: 'सामान', left: 'बचा', price: 'बेचने का दाम', buy: 'खरीद', margin: 'मुनाफ़ा', reorder: 'कम माना जाए', expiry: 'एक्सपायरी', low: 'कम', expired: 'खत्म', notCounted: 'गिना नहीं' },
  },
  mr: {
    nav: { today: 'आज', khata: 'पूर्ण खाते', customers: 'ग्राहक', stock: 'माल' },
    periods: { today: 'आज', yesterday: 'काल', week: '7 दिवस', month: '30 दिवस', all: 'सर्व' },
    kinds: { all: 'सर्व', sale: 'विक्री', payment: 'जमा', udhaar: 'उधारी', upi: 'UPI' },
    search: 'नाव किंवा माल शोधा', searchPeople: 'ग्राहक शोधा', searchGoods: 'माल शोधा', entries: (n) => `${n} नोंदी`, none: 'यात एकही नोंद नाही',
    sum: { sales: 'विक्री', cash: 'रोख मिळाले', upi: 'UPI मिळाले', upiStuck: 'UPI अडकले', udhaar: 'उधारी दिली', paid: 'जमा मिळाले' },
    col: { when: 'वेळ', who: 'ग्राहक', what: 'काय', total: 'एकूण', paid: 'मिळाले', udhaar: 'उधारी', upi: 'UPI', said: 'बोललेले' },
    kind: { sale: 'विक्री', return: 'परत', payment: 'जमा', opening_balance: 'उधारी जोडली', stock_in: 'माल आला', stock_adjust: 'मोजणी', upi_in: 'UPI आले', bank_check: 'बँक तपासणी', limit: 'उधारी मर्यादा', shortage: 'दिले नाही' },
    cash: 'रोख ग्राहक', reversed: 'काढली', dayTotal: 'दिवसाची विक्री',
    people: { name: 'नाव', area: 'भाग', phone: 'फोन', balance: 'बाकी', last: 'शेवटची नोंद', count: 'नोंदी', total: 'एकूण उधारी', pick: 'एखादा ग्राहक निवडा, त्यांचा पूर्ण हिशोब इथे दिसेल', advance: 'जास्त जमा', clear: 'काही बाकी नाही' },
    goods: { item: 'माल', left: 'उरलेला', price: 'विक्री किंमत', buy: 'खरेदी', margin: 'नफा', reorder: 'कमी मानावा', expiry: 'मुदत', low: 'कमी', expired: 'संपली', notCounted: 'मोजले नाही' },
  },
  en: {
    nav: { today: 'Today', khata: 'Full khata', customers: 'Customers', stock: 'Stock' },
    periods: { today: 'Today', yesterday: 'Yesterday', week: '7 days', month: '30 days', all: 'All' },
    kinds: { all: 'All', sale: 'Sales', payment: 'Payments', udhaar: 'Udhaar', upi: 'UPI' },
    search: 'Search a name or item', searchPeople: 'Search customers', searchGoods: 'Search items', entries: (n) => `${n} entries`, none: 'No entries here',
    sum: { sales: 'Sales', cash: 'Cash received', upi: 'UPI received', upiStuck: 'UPI pending', udhaar: 'Udhaar given', paid: 'Payments received' },
    col: { when: 'Time', who: 'Customer', what: 'What', total: 'Total', paid: 'Paid', udhaar: 'Udhaar', upi: 'UPI', said: 'What was said' },
    kind: { sale: 'Sale', return: 'Return', payment: 'Payment', opening_balance: 'Udhaar added', stock_in: 'Stock in', stock_adjust: 'Count', upi_in: 'UPI in', bank_check: 'Bank check', limit: 'Credit limit', shortage: 'Not given' },
    cash: 'Walk-in', reversed: 'Removed', dayTotal: 'Sales that day',
    people: { name: 'Name', area: 'Area', phone: 'Phone', balance: 'Owes', last: 'Last entry', count: 'Entries', total: 'Total udhaar', pick: 'Pick a customer to see their whole account here', advance: 'Paid ahead', clear: 'Owes nothing' },
    goods: { item: 'Item', left: 'In stock', price: 'Selling price', buy: 'Bought at', margin: 'Margin', reorder: 'Low below', expiry: 'Expiry', low: 'Low', expired: 'Expired', notCounted: 'not counted' },
  },
};

const DAY = 86_400_000;
const DASH = '<span class="dash">—</span>';
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

function inPeriod(at, period, now) {
  const t = new Date(at);
  const today = startOfDay(now);
  if (period === 'today') return t >= today;
  if (period === 'yesterday') return t >= new Date(today - DAY) && t < today;
  if (period === 'week') return t >= new Date(today - 6 * DAY);
  if (period === 'month') return t >= new Date(today - 29 * DAY);
  return true;
}

function kindOf(e) {
  if (e.type === 'sale') return e.udhaar ? ['sale', 'udhaar'] : ['sale'];
  if (e.type === 'payment') return ['payment'];
  if (e.type === 'opening_balance') return ['udhaar'];
  if (e.type === 'upi_in') return ['upi'];
  if (e.type === 'return') return ['sale'];
  return [];
}

// A return is money going back: shown with a minus.
const signed = (p) => (p < 0 ? `−${rupee(-p)}` : rupee(p));

const goodsOf = (s, e, lang) => (e.lines || []).map((l) => { const it = L.findItem(s, l.itemId); return `${itemName(it, lang)} ${qty(l.q, it?.unit, lang)}`; }).join(', ');

// One row of the full khata.
function rowHtml(s, x, truth, lang, u, { compact = false } = {}) {
  const e = x.entry;
  const who = e.customerId ? personName(L.findCustomer(s, e.customerId), lang)
    : e.type === 'sale' ? u.cash : u.kind[e.type] || '';
  let what = goodsOf(s, e, lang);
  if (e.type === 'stock_adjust') { const it = L.findItem(s, e.itemId); what = it ? `${itemName(it, lang)} ${qty(e.counted, it.unit, lang)}` : ''; }
  if (e.type === 'upi_in') what = [e.app, e.payer].filter(Boolean).join(', ');
  if (e.type === 'limit') what = rupee(e.amount); // a credit limit moves no money: shown with no amount columns
  if (e.type === 'shortage') what = e.itemIds.map((id) => itemName(L.findItem(s, id), lang)).join(', ');
  const kindTag = `<span class="tag k-${e.type}">${esc(u.kind[e.type] || e.type)}</span>`;
  const total = e.type === 'sale' ? e.total : e.type === 'return' ? -e.amount : e.type === 'payment' || e.type === 'opening_balance' || e.type === 'upi_in' ? e.amount : e.type === 'stock_in' ? e.cost || 0 : 0;
  const udhaar = e.type === 'sale' ? e.udhaar : e.type === 'opening_balance' ? e.amount : 0;
  const st = !x.reversed && truth.rows.get(e.id);
  const unseen = st && (st.status === 'waiting' || st.status === 'missing');
  const paid = e.type === 'sale' ? e.paid : e.type === 'payment' ? e.amount : 0;
  const paidCell = unseen ? '<span class="dash">—</span>' : paid ? rupee(paid) : '';
  const upi = st ? `<span class="tag ${st.status === 'undecided' ? 'waiting' : st.status}">${{ confirmed: '✔', double: '✔✔', waiting: '⏳', missing: '✖', undecided: '?' }[st.status]}</span>`
    : e.type === 'upi_in' && truth.unmatched.some((m) => m.id === e.id) ? '<span class="tag waiting">?</span>'
    : e.via === 'card' ? `<span class="tag">${esc(lang === 'en' ? 'Card' : 'कार्ड')}</span>` : '';
  const removed = x.reversed ? ` <span class="tag">${esc(u.reversed)}</span>` : '';
  if (compact) {
    // One customer's history: no name column, what was said sits under the goods.
    return `<tr class="${x.reversed ? 'reversed' : ''}">
      <td class="when">${esc(dayOf(e.at, lang))}<br>${esc(timeOf(e.at, lang))}</td>
      <td class="what">${kindTag} ${esc(what)}${removed}${e.heard ? `<div class="said">“${esc(e.heard)}”</div>` : ''}</td>
      <td class="num">${total ? signed(total) : ''}</td>
      <td class="num in">${paidCell}</td>
      <td class="num out">${udhaar ? rupee(udhaar) : ''}</td>
      <td class="mid">${upi}</td>
    </tr>`;
  }
  return `<tr class="${x.reversed ? 'reversed' : ''}">
    <td class="when">${esc(timeOf(e.at, lang))}</td>
    <td class="who">${esc(who)}${removed}</td>
    <td class="what">${kindTag} ${esc(what)}</td>
    <td class="num${unseen ? ' wait' : ''}">${total ? signed(total) : ''}</td>
    <td class="num in">${paidCell}</td>
    <td class="num out">${udhaar ? rupee(udhaar) : ''}</td>
    <td class="mid">${upi}</td>
    <td class="said">${e.heard ? `<span>“${esc(e.heard)}”</span>` : ''}</td>
  </tr>`;
}

export function khataView(s, truth, lang, f, now = new Date()) {
  const u = V[lang];
  const q = (f.q || '').trim().toLowerCase();
  const list = L.visibleEntries(s).filter((x) => {
    const e = x.entry;
    if (e.type === 'upi_in' && !truth.unmatched.some((m) => m.id === e.id)) return false;
    if (!inPeriod(e.at, f.period, now)) return false;
    if (f.kind !== 'all' && !kindOf(e).includes(f.kind)) return false;
    if (!q) return true;
    const who = e.customerId ? `${personName(L.findCustomer(s, e.customerId), lang)} ${personName(L.findCustomer(s, e.customerId), 'en')}` : '';
    return `${who} ${goodsOf(s, e, lang)} ${goodsOf(s, e, 'en')} ${e.heard || ''}`.toLowerCase().includes(q);
  });
  // Sums for what is shown (removed entries do not count).
  const sum = { sales: 0, cash: 0, upi: 0, upiStuck: 0, udhaar: 0, paid: 0 };
  for (const { entry: e, reversed } of list) {
    if (reversed) continue;
    const st = truth.rows.get(e.id);
    const upiPart = (amount) => { if (st && (st.status === 'waiting' || st.status === 'missing')) sum.upiStuck += amount; else sum.upi += amount; };
    if (e.type === 'sale') { sum.sales += e.total; sum.udhaar += e.udhaar; const settled = e.via === 'unknown' && st?.status && st.status !== 'undecided' ? e.paid : 0; const upi = L.upiOf(e) + settled; if (upi) upiPart(upi); sum.cash += e.paid - upi - (e.via === 'card' ? e.paid : 0); }
    if (e.type === 'return') { sum.sales -= e.amount; if (e.refund === 'cash') sum.cash -= e.amount; else sum.udhaar -= e.amount; }
    if (e.type === 'payment') { sum.paid += e.amount; if (e.via === 'upi') upiPart(e.amount); else if (e.via !== 'card') sum.cash += e.amount; }
    if (e.type === 'opening_balance') sum.udhaar += e.amount;
  }
  const chips = (group, values, current) => Object.entries(values).map(([k, label]) =>
    `<button type="button" class="chip" data-${group}="${k}" aria-pressed="${k === current}">${esc(label)}</button>`).join('');
  // Group by day, newest first, with the day's sales beside the date.
  let body = '';
  let day = '';
  for (const x of list) {
    const d = startOfDay(new Date(x.entry.at)).toISOString();
    if (d !== day) {
      day = d;
      const sales = list.filter((y) => !y.reversed && y.entry.type === 'sale' && startOfDay(new Date(y.entry.at)).toISOString() === d).reduce((a, y) => a + y.entry.total, 0);
      body += `<tr class="day"><th colspan="8"><span>${esc(dayOf(x.entry.at, lang))}</span>${sales ? `<span class="day-sum">${esc(u.dayTotal)} ${rupee(sales)}</span>` : ''}</th></tr>`;
    }
    body += rowHtml(s, x, truth, lang, u);
  }
  const card = (key, tone = '') => `<div class="sum ${tone}"><span>${esc(u.sum[key])}</span><b>${rupee(sum[key])}</b></div>`;
  return `<div class="page-tools">
      <div class="chips">${chips('period', u.periods, f.period)}</div>
      <div class="chips">${chips('kind', u.kinds, f.kind)}</div>
      <input type="search" id="search" value="${esc(f.q || '')}" placeholder="${esc(u.search)}" aria-label="${esc(u.search)}">
    </div>
    <section class="sums">${card('sales')}${card('cash', 'in')}${card('upi', 'in')}${card('upiStuck', sum.upiStuck ? 'wait' : '')}${card('udhaar', 'out')}${card('paid', 'in')}</section>
    <section class="table-card">
      <p class="count">${esc(u.entries(list.length))}</p>
      ${list.length ? `<table class="ledger"><thead><tr><th>${u.col.when}</th><th>${u.col.who}</th><th>${u.col.what}</th><th class="num">${u.col.total}</th><th class="num">${u.col.paid}</th><th class="num">${u.col.udhaar}</th><th class="mid">${u.col.upi}</th><th>${u.col.said}</th></tr></thead><tbody>${body}</tbody></table>`
        : `<p class="nothing">${esc(u.none)}</p>`}
    </section>`;
}

export function customersView(s, truth, lang, f) {
  const u = V[lang];
  const p = u.people;
  const bal = L.balances(s);
  const last = new Map();
  const count = new Map();
  for (const e of s.entries) if (e.customerId) { last.set(e.customerId, e.at); count.set(e.customerId, (count.get(e.customerId) || 0) + 1); }
  const q = (f.q || '').trim().toLowerCase();
  const people = [...s.customers]
    .filter((c) => !q || `${personName(c, lang)} ${c.name} ${placeName(c, lang)}`.toLowerCase().includes(q))
    .sort((a, b) => bal.get(b.id) - bal.get(a.id) || personName(a, lang).localeCompare(personName(b, lang)));
  const phones = s.customers.some((c) => c.phone);
  const rows = people.map((c) => {
    const b = bal.get(c.id) || 0;
    return `<tr class="pick${f.customer === c.id ? ' on' : ''}" data-customer="${c.id}" tabindex="0">
      <td class="who">${esc(personName(c, lang))}</td><td>${esc(placeName(c, lang))}</td>${phones ? `<td>${esc(c.phone || '')}</td>` : ''}
      <td>${last.get(c.id) ? esc(dayOf(last.get(c.id), lang)) : ''}</td><td class="num">${count.get(c.id) || 0}</td>
      <td class="num ${b > 0 ? 'out' : ''}">${b > 0 ? rupee(b) : b < 0 ? `${esc(p.advance)} ${rupee(-b)}` : esc(p.clear)}</td></tr>`;
  }).join('');
  const c = f.customer && L.findCustomer(s, f.customer);
  const detail = c ? (() => {
    const b = bal.get(c.id) || 0;
    const hist = L.visibleEntries(s, { customerId: c.id });
    return `<header class="detail-head"><div><h2>${esc(personName(c, lang))}</h2><p>${esc([placeName(c, lang), c.phone].filter(Boolean).join(', '))}</p></div>
      <div class="detail-bal"><span>${esc(p.balance)}</span><b class="${b > 0 ? 'out' : ''}">${rupee(Math.max(b, 0))}</b></div></header>
      <table class="ledger small"><thead><tr><th>${u.col.when}</th><th>${u.col.what}</th><th class="num">${u.col.total}</th><th class="num">${u.col.paid}</th><th class="num">${u.col.udhaar}</th><th class="mid">${u.col.upi}</th></tr></thead>
      <tbody>${hist.map((x) => rowHtml(s, x, truth, lang, u, { compact: true })).join('')}</tbody></table>`;
  })() : `<p class="nothing">${esc(p.pick)}</p>`;
  return `<div class="page-tools"><input type="search" id="search" value="${esc(f.q || '')}" placeholder="${esc(u.searchPeople)}" aria-label="${esc(u.searchPeople)}">
      <span class="tool-sum">${esc(p.total)} <b class="out">${rupee(L.totalUdhaar(s))}</b></span></div>
    <div class="split">
      <section class="table-card"><table class="ledger"><thead><tr><th>${p.name}</th><th>${p.area}</th>${phones ? `<th>${p.phone}</th>` : ''}<th>${p.last}</th><th class="num">${p.count}</th><th class="num">${p.balance}</th></tr></thead><tbody>${rows}</tbody></table></section>
      <section class="table-card detail">${detail}</section>
    </div>`;
}

export function stockView(s, lang, f) {
  const u = V[lang];
  const g = u.goods;
  const levels = L.stockLevels(s);
  const q = (f.q || '').trim().toLowerCase();
  const ratio = (it) => (levels.has(it.id) ? levels.get(it.id) / Math.max(it.reorderAt * L.Q, 1) : Infinity);
  const items = [...s.items]
    .filter((it) => !q || `${itemName(it, lang)} ${itemName(it, 'en')}`.toLowerCase().includes(q))
    .sort((a, b) => ratio(a) - ratio(b) || itemName(a, lang).localeCompare(itemName(b, lang)));
  const rows = items.map((it) => {
    const have = levels.get(it.id);
    const counted = have != null;
    const low = counted && have <= it.reorderAt * L.Q;
    const unit = UNIT_LABEL[it.unit]?.[lang] || it.unit;
    const last = L.lastPurchase(s, it.id);
    const ex = counted && have > 0 ? L.latestExpiry(s, it.id) : null;
    const days = ex ? daysUntil(ex.expiry) : null;
    return `<tr class="${low ? 'low' : ''}">
      <td class="who">${esc(itemName(it, lang))}${low ? ` <span class="tag missing">${esc(g.low)}</span>` : ''}</td>
      <td class="num ${low ? 'out' : ''}">${counted ? esc(qty(have, it.unit, lang)) : `<span class="dash">${esc(g.notCounted)}</span>`}</td>
      <td class="num">${rupee(it.price)}/${esc(unit)}</td>
      <td class="num">${last ? `${rupee(last.perUnit)}/${esc(unit)}` : DASH}</td>
      <td class="num ${last && it.price - last.perUnit < 0 ? 'out' : 'in'}">${last ? rupee(it.price - last.perUnit) : DASH}</td>
      <td class="num">${it.reorderAt ? esc(qty(it.reorderAt * L.Q, it.unit, lang)) : DASH}</td>
      <td class="${days != null && days <= 30 ? 'out' : ''}">${ex ? `${esc(dateOf(ex.expiry, lang))}${days < 0 ? ` (${esc(g.expired)})` : ''}` : DASH}</td></tr>`;
  }).join('');
  return `<div class="page-tools"><input type="search" id="search" value="${esc(f.q || '')}" placeholder="${esc(u.searchGoods)}" aria-label="${esc(u.searchGoods)}"></div>
    <section class="table-card"><table class="ledger"><thead><tr><th>${g.item}</th><th class="num">${g.left}</th><th class="num">${g.price}</th><th class="num">${g.buy}</th><th class="num">${g.margin}</th><th class="num">${g.reorder}</th><th>${g.expiry}</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

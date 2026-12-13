// The laptop or TV screen at the counter: today's khata as an open bahi, big and read-only.
// Left page: money that came in. Right page: money still out (udhaar, UPI not yet seen).
// Source: Google Drive (the phone's synced copy), read every 10 seconds. Without Drive it
// shows the khata saved in this browser and updates when another tab changes it.
// Nothing here writes: entries are made by voice on the phone.
import * as L from './lib/ledger.js';
import { reconcile } from './lib/reconcile.js';
import { rupee, qty, itemName, personName, timeOf, dayOf } from './lib/format.js';
import { readSaved } from './lib/storage.js';
import { countUp, freshness, reduced } from './lib/motion.js';
import { driveAvailable, getToken, readKhata } from './drive.js';
import { V, khataView, customersView, stockView } from './screen-views.js';
import { startTour } from './tour.js';

const STORE = 'bolkhata.v1';
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const T = {
  hi: { title: 'बोलखाता', sales: 'आज की बिक्री', upiOk: 'UPI मिला', upiStuck: 'UPI अटका', totalUdhaar: 'कुल उधार',
    inTitle: 'आया', inSub: 'नकद, UPI और जमा', outTitle: 'बाकी', outSub: 'उधार और अटका UPI', debtors: 'सबसे ज़्यादा उधार', low: 'कम सामान',
    cash: 'नकद ग्राहक', paidCash: 'नकद', returned: 'वापसी', refundCash: 'पैसे लौटाए', refundUdhaar: 'उधार से घटा', payment: 'जमा', udhaar: 'उधार', added: 'उधार जोड़ा', upiIn: 'UPI आया', whose: 'किसका?',
    drive: (t) => `लाइव, Google Drive से (${t})`, tour: 'डेमो देखें', talkApp: '🎤 बोलकर लिखें', local: 'लाइव दुकान स्क्रीन', connect: 'Google Drive से जोड़ें',
    emptyIn: 'आज अभी कुछ नहीं आया', emptyOut: 'आज कुछ बाकी नहीं', none: 'कोई नहीं',
    empty: 'अभी कोई एंट्री नहीं। फ़ोन पर बोलिए, यहाँ लिख जाएगा।', st: { confirmed: 'UPI ✔', double: 'UPI ✔✔', waiting: 'UPI ⏳', missing: 'UPI ✖ नहीं आया' } },
  mr: { title: 'बोलखाता', sales: 'आजची विक्री', upiOk: 'UPI मिळाले', upiStuck: 'UPI अडकले', totalUdhaar: 'एकूण उधारी',
    inTitle: 'आले', inSub: 'रोख, UPI आणि जमा', outTitle: 'बाकी', outSub: 'उधारी आणि अडकलेले UPI', debtors: 'सर्वात जास्त उधारी', low: 'कमी माल',
    cash: 'रोख ग्राहक', paidCash: 'रोख', returned: 'परत', refundCash: 'पैसे परत दिले', refundUdhaar: 'उधारीतून कमी', payment: 'जमा', udhaar: 'उधारी', added: 'उधारी जोडली', upiIn: 'UPI आले', whose: 'कोणाचे?',
    drive: (t) => `लाइव्ह, Google Drive वरून (${t})`, tour: 'डेमो पाहा', talkApp: '🎤 बोलून लिहा', local: 'लाइव्ह दुकान स्क्रीन', connect: 'Google Drive ला जोडा',
    emptyIn: 'आज अजून काही आले नाही', emptyOut: 'आज काही बाकी नाही', none: 'कोणी नाही',
    empty: 'अजून नोंद नाही. फोनवर बोला, इथे लिहिले जाईल.', st: { confirmed: 'UPI ✔', double: 'UPI ✔✔', waiting: 'UPI ⏳', missing: 'UPI ✖ आला नाही' } },
  en: { title: 'BolKhata', sales: "Today's sales", upiOk: 'UPI received', upiStuck: 'UPI pending', totalUdhaar: 'Total udhaar',
    inTitle: 'Came in', inSub: 'Cash, UPI and payments', outTitle: 'Still out', outSub: 'Udhaar and UPI not yet seen', debtors: 'Biggest udhaar', low: 'Low stock',
    cash: 'Walk-in', paidCash: 'Cash', returned: 'Return', refundCash: 'Money back', refundUdhaar: 'Off udhaar', payment: 'Payment', udhaar: 'Udhaar', added: 'Udhaar added', upiIn: 'UPI in', whose: 'Whose?',
    drive: (t) => `Live from Google Drive (${t})`, tour: 'See the demo', talkApp: '🎤 Speak an entry', local: 'Live shop screen', connect: 'Connect Google Drive',
    emptyIn: 'Nothing came in yet today', emptyOut: 'Nothing pending today', none: 'Nobody',
    empty: 'No entries yet. Speak on the phone; it is written here.', st: { confirmed: 'UPI ✔', double: 'UPI ✔✔', waiting: 'UPI ⏳', missing: 'UPI ✖ not received' } },
};

const view = { lang: (() => { try { return ['hi', 'mr', 'en'].includes(localStorage.getItem('bolkhata.lang')) ? localStorage.getItem('bolkhata.lang') : 'hi'; } catch { return 'hi'; } })(),
  state: null, source: 'local', at: null, error: '', sides: new Map(),
  tab: ['today', 'khata', 'customers', 'stock'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'today',
  filter: { period: 'week', kind: 'all', q: '', customer: null } };
const t = () => T[view.lang];
const fresh = freshness(2600);

function localKhata() {
  try {
    const found = readSaved(localStorage.getItem(STORE));
    return found.kind === 'ok' ? found.state : null;
  } catch { return null; }
}

const goods = (s, lines) => lines.map((l) => { const it = L.findItem(s, l.itemId); return `${itemName(it, view.lang)} ${qty(l.q, it?.unit, view.lang)}`; }).join(', ');

// Split today's entries across the two pages, the way a munim would: what came in
// on the left, what is still owed on the right. A UPI sale counts as "in" only once
// the money was seen (soundbox, alert or bank SMS).
function pages(s, truth) {
  const u = t();
  const left = [];
  const right = [];
  const now = new Date();
  const todays = L.visibleEntries(s).filter((x) => !x.reversed && L.isSameDay(x.entry.at, now)).map((x) => x.entry);
  for (const e of todays) {
    const who = e.customerId ? personName(L.findCustomer(s, e.customerId), view.lang) : '';
    const st = truth.rows.get(e.id);
    const unseen = st && (st.status === 'waiting' || st.status === 'missing');
    const upiTag = st ? `<span class="tag ${st.status}">${esc(u.st[st.status])}</span>` : '';
    const line = (side, key, extra) => side.push({ id: `${e.id}:${key}`, at: e.at, ...extra });
    if (e.type === 'sale') {
      const what = goods(s, e.lines);
      if (e.paid) line(unseen ? right : left, 'paid', { who: who || u.cash, what, amount: e.paid, unseen, tag: upiTag || `<span class="tag">${esc(u.paidCash)}</span>` });
      if (e.udhaar) line(right, 'udhaar', { who: who || u.cash, what, amount: e.udhaar, tag: `<span class="tag udhaar">${esc(u.udhaar)}</span>` });
    } else if (e.type === 'payment') {
      line(unseen ? right : left, 'pay', { who, what: u.payment, amount: e.amount, unseen, tag: upiTag || `<span class="tag">${esc(u.payment)}</span>` });
    } else if (e.type === 'return') {
      line(right, 'ret', { who: who || u.cash, what: `${u.returned}: ${goods(s, e.lines)}`, amount: e.amount, tag: `<span class="tag">${esc(e.refund === 'cash' ? u.refundCash : u.refundUdhaar)}</span>` });
    } else if (e.type === 'opening_balance') {
      line(right, 'ob', { who, what: u.added, amount: e.amount, tag: `<span class="tag udhaar">${esc(u.udhaar)}</span>` });
    } else if (e.type === 'upi_in' && truth.unmatched.some((x) => x.id === e.id)) {
      line(left, 'in', { who: u.upiIn, what: [e.app, e.payer].filter(Boolean).join(', '), amount: e.amount, tag: `<span class="tag waiting">${esc(u.whose)}</span>` });
    }
  }
  // UPI not seen yet goes first on the right: that is the money to watch.
  right.sort((a, b) => Number(Boolean(b.unseen)) - Number(Boolean(a.unseen)));
  return { left, right };
}

const ROWS = 6; // never scrolls on a projector
const vtName = (id) => `l-${id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;

function lineHtml(x, side) {
  const f = fresh.attrs(x.id);
  const was = view.sides.get(x.id);
  const moved = was && was !== side ? ' moved' : '';
  return `<li class="line${x.unseen ? ' unseen' : ''}${f.cls}${moved}"${f.style.replace('"', `"view-transition-name:${vtName(x.id)};`) || ` style="view-transition-name:${vtName(x.id)}"`}>
    <span class="when">${esc(timeOf(x.at, view.lang))}</span>
    <span class="who">${esc(x.who)}${x.what ? `<small>${esc(x.what)}</small>` : ''}</span>
    <span class="tags">${x.tag || ''}</span>
    <b class="amt ${side}">${side === 'in' ? '+' : ''}${rupee(x.amount)}</b>
  </li>`;
}

function columnHtml(side, title, sub, lines, emptyText) {
  const total = lines.reduce((sum, x) => sum + x.amount, 0);
  const more = lines.length > ROWS ? `<li class="more">+${lines.length - ROWS}</li>` : '';
  return `<section class="col ${side}">
    <header class="col-head">
      <div><h2>${esc(title)}</h2><p>${esc(sub)}</p></div>
      <b class="col-total" data-count="col-${side}" data-value="${total}">${rupee(total)}</b>
    </header>
    <ol class="lines">${lines.slice(0, ROWS).map((x) => lineHtml(x, side)).join('') || `<li class="nothing">${esc(emptyText)}</li>`}${more}</ol>
  </section>`;
}

function render({ animate = false } = {}) {
  // A change from the phone: let the rows glide to their new places (a UPI line moves
  // from "still out" to "came in" when its money is seen). Same-page update otherwise.
  if (animate && document.startViewTransition && !document.hidden && !reduced()) {
    const t = document.startViewTransition(draw);
    t.ready?.catch(() => {}); // skipped by a newer one: expected
    t.finished?.catch(() => {});
  }
  else draw();
}

function draw() {
  document.documentElement.lang = view.lang;
  const u = t();
  $('title').textContent = u.title;
  document.title = `${u.title} · ${u.sales}`;
  $('langs').innerHTML = ['hi', 'mr', 'en'].map((l) => `<button type="button" data-lang="${l}" aria-pressed="${l === view.lang}">${{ hi: 'हिंदी', mr: 'मराठी', en: 'English' }[l]}</button>`).join('');
  const connect = $('connect');
  connect.hidden = !driveAvailable() || view.source === 'drive';
  connect.textContent = u.connect;
  const live = view.source === 'drive' && view.at && !view.error;
  $('source').className = `source${view.error ? ' error' : ' live'}`;
  $('tourBtn').textContent = u.tour;
  $('talkApp').textContent = u.talkApp;
  $('source').textContent = view.error || (live ? u.drive(timeOf(view.at.toISOString(), view.lang)) : u.local);
  const v = V[view.lang];
  const icons = {
    today: '<path d="M12 7v5l3 2"/><circle cx="12" cy="12" r="8.5"/>',
    khata: '<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7.5h6M9 11h6"/>',
    customers: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.6.8 2.7 2.5 3 5.2"/>',
    stock: '<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9"/>',
  };
  $('nav').innerHTML = Object.entries(v.nav).map(([k, label]) => `<a href="#${k}" data-tab="${k}"${view.tab === k ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${icons[k]}</svg>${esc(label)}</a>`).join('');
  document.body.dataset.tab = view.tab;
  const s = view.state;
  if (!s) { $('main').innerHTML = `<p class="blank">${esc(u.empty)}</p>`; return; }
  const search = document.activeElement?.id === 'search' ? { at: $('search').selectionStart } : null;
  if (view.tab !== 'today') {
    const truth = reconcile(s);
    $('main').innerHTML = view.tab === 'khata' ? khataView(s, truth, view.lang, view.filter)
      : view.tab === 'customers' ? customersView(s, truth, view.lang, view.filter) : stockView(s, view.lang, view.filter);
    if (search) { $('search').focus(); $('search').setSelectionRange(search.at, search.at); } // typing must not lose its place
    return;
  }

  const day = L.dayStats(s, new Date());
  const truth = reconcile(s);
  const stuck = truth.totals.waitingAmount + truth.totals.missingAmount;
  const { left, right } = pages(s, truth);
  fresh.see([...left, ...right].map((x) => x.id));
  const debtors = L.topDebtors(s).slice(0, 4).map((d) => `<li>${esc(personName(d.customer, view.lang))} <b>${rupee(d.paise)}</b></li>`).join('');
  const low = L.lowStock(s).slice(0, 5).map(({ item, q }) => `<li>${esc(itemName(item, view.lang))} <b>${esc(qty(q, item.unit, view.lang))}</b></li>`).join('');
  const tile = (key, label, value, tone = '') => `<div class="tile ${tone}"><span>${label}</span><b data-count="${key}" data-value="${value}">${rupee(value)}</b></div>`;

  $('main').innerHTML = `
    <section class="tiles">
      ${tile('sales', esc(u.sales), day.sales)}
      ${tile('upiOk', `${esc(u.upiOk)} ✔`, truth.totals.verifiedAmount, `ok${view.prevOk != null && truth.totals.verifiedAmount > view.prevOk ? ' arrived' : ''}`)}
      ${tile('upiStuck', `${esc(u.upiStuck)} ${truth.totals.missing ? '✖' : '⏳'}`, stuck, truth.totals.missing ? 'miss' : stuck ? 'wait' : '')}
      ${tile('udhaar', esc(u.totalUdhaar), L.totalUdhaar(s), 'owed')}
    </section>
    <div class="cols">
      ${columnHtml('in', u.inTitle, u.inSub, left, u.emptyIn)}
      ${columnHtml('out', u.outTitle, u.outSub, right, u.emptyOut)}
    </div>
    <section class="foot">
      <div class="foot-card"><h3>${esc(u.debtors)}</h3><ul>${debtors || `<li>${esc(u.none)}</li>`}</ul></div>
      ${low ? `<div class="foot-card"><h3>${esc(u.low)}</h3><ul>${low}</ul></div>` : ''}
    </section>`;
  view.prevOk = truth.totals.verifiedAmount;
  view.sides = new Map([...left.map((x) => [x.id, 'in']), ...right.map((x) => [x.id, 'out'])]);
  countUp($('main'), rupee);
}

async function pullDrive(interactive = false) {
  let changed = false;
  try {
    await getToken({ interactive });
    const { khata } = await readKhata();
    changed = Boolean(khata) && khata.entries?.length !== view.state?.entries?.length; // the ledger only grows
    if (khata) view.state = khata;
    view.source = 'drive';
    view.at = new Date();
    view.error = '';
  } catch (err) {
    if (interactive || view.source === 'drive') view.error = `Drive: ${err.message}`;
  }
  render({ animate: Boolean(changed) });
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button, a[data-tab], tr[data-customer]');
  if (!b) return;
  if (b.dataset.lang) { view.lang = b.dataset.lang; render(); }
  if (b.id === 'connect') pullDrive(true);
  if (b.dataset.period) { view.filter.period = b.dataset.period; render(); }
  if (b.dataset.kind) { view.filter.kind = b.dataset.kind; render(); }
  if (b.dataset.customer) { view.filter.customer = view.filter.customer === b.dataset.customer ? null : b.dataset.customer; render(); }
});
const TOUR = {
  hi: { labels: { next: 'आगे', done: 'समाप्त', skip: 'छोड़ें', of: (a, b) => `${a} / ${b}` },
    tiles: 'आज के चार आँकड़े: बिक्री, UPI जो सच में मिला, UPI जो अटका है, और कुल उधार।',
    in: 'आया: जो पैसा सच में आ गया: नकद, जमा, और वो UPI जिसे साउंडबॉक्स या पेमेंट-ऐप ने पक्का किया।',
    out: 'बाकी: उधार, और वो UPI जो अभी दिखा नहीं। पैसा आते ही वो लाइन बाईं तरफ़ खिसक जाती है।',
    source: 'फ़ोन पर बोली गई हर एंट्री यहाँ अपने-आप आती है (एक ही Google Drive से)।',
    khata: 'पूरा खाता: हर एंट्री, हर दिन। आज, कल, 7 दिन, 30 दिन या सब; नाम या सामान से खोजिए।',
    customers: 'ग्राहक: हर ग्राहक का बाकी। किसी पर दबाइए, उसका पूरा हिसाब दाईं तरफ़ दिखेगा।',
    stock: 'सामान: स्टॉक, बेचने और खरीद का दाम, मुनाफ़ा और एक्सपायरी। कम सामान ऊपर।' },
  mr: { labels: { next: 'पुढे', done: 'संपले', skip: 'सोडा', of: (a, b) => `${a} / ${b}` },
    tiles: 'आजचे चार आकडे: विक्री, खरोखर मिळालेले UPI, अडकलेले UPI, आणि एकूण उधारी.',
    in: 'आले: खरोखर आलेले पैसे: रोख, जमा, आणि साउंडबॉक्स किंवा पेमेंट-ॲपने पक्के केलेले UPI.',
    out: 'बाकी: उधारी, आणि अजून न दिसलेले UPI. पैसे येताच ती ओळ डावीकडे सरकते.',
    source: 'फोनवर बोललेली प्रत्येक नोंद इथे आपोआप येते (एकाच Google Drive मधून).',
    khata: 'पूर्ण खाते: प्रत्येक नोंद, प्रत्येक दिवस. आज, काल, 7 दिवस, 30 दिवस किंवा सर्व; नाव किंवा मालाने शोधा.',
    customers: 'ग्राहक: प्रत्येकाची बाकी. एखाद्यावर दाबा, त्यांचा पूर्ण हिशोब उजवीकडे दिसेल.',
    stock: 'माल: स्टॉक, विक्री व खरेदी किंमत, नफा आणि मुदत. कमी माल वर.' },
  en: { labels: { next: 'Next', done: 'Done', skip: 'Skip', of: (a, b) => `${a} / ${b}` },
    tiles: "Today's four numbers: sales, UPI that really arrived, UPI still pending, and total udhaar.",
    in: 'Came in: money that really arrived: cash, payments, and UPI confirmed by the soundbox or payment app.',
    out: 'Still out: udhaar, and UPI not seen yet. When the money arrives, that line glides to the left.',
    source: 'Every entry spoken on the phone shows up here by itself (through the same Google Drive).',
    khata: 'Full khata: every entry, every day. Today, yesterday, 7 days, 30 days or all; search by name or item.',
    customers: "Customers: everyone's balance. Click one to see their whole account on the right.",
    stock: 'Stock: levels, selling and buying price, margin and expiry. Low stock first.' },
};
function screenTour() {
  const x = TOUR[view.lang];
  const goTo = (tab) => () => { if (view.tab !== tab) location.hash = `#${tab}`; };
  startTour([
    { target: '.tiles', text: x.tiles, before: goTo('today') },
    { target: '.col.in', text: x.in, before: goTo('today') },
    { target: '.col.out', text: x.out, before: goTo('today') },
    { target: '#source', text: x.source },
    { target: '.page-tools', text: x.khata, before: goTo('khata') },
    { target: '.split', text: x.customers, before: goTo('customers') },
    { target: '.table-card', text: x.stock, before: goTo('stock') },
  ], { labels: x.labels });
}
$('tourBtn').addEventListener('click', screenTour);
if (new URLSearchParams(location.search).has('tour')) setTimeout(screenTour, 800);

document.addEventListener('keydown', (e) => {
  const row = e.target.closest?.('tr[data-customer]');
  if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); }
});
document.addEventListener('input', (e) => { if (e.target.id === 'search') { view.filter.q = e.target.value; render(); } });
window.addEventListener('hashchange', () => {
  const tab = location.hash.slice(1);
  if (!['today', 'khata', 'customers', 'stock'].includes(tab) || tab === view.tab) return;
  view.tab = tab;
  view.filter.q = '';
  render();
});
// Same browser, another tab (the app): show its changes at once.
window.addEventListener('storage', (e) => { if (e.key === STORE && view.source === 'local') { view.state = localKhata(); render({ animate: true }); } });
setInterval(() => { if (view.source === 'drive' && !document.hidden) pullDrive(); }, 3_000); // on stage, a phone entry shows in seconds
setInterval(render, 30_000); // the day's totals roll over at midnight

view.state = localKhata();
render();
if (driveAvailable()) pullDrive(false); // works at once if this tab already signed in

// The laptop or TV screen at the counter: the same khata as the phone, big and read-only.
// Source: Google Drive (the phone's synced copy), read every 10 seconds. Without Drive it
// shows the khata saved in this browser and updates when another tab changes it.
// Nothing here writes: entries are made by voice on the phone.
import * as L from './lib/ledger.js';
import { reconcile } from './lib/reconcile.js';
import { rupee, qty, itemName, personName, timeOf, dayOf } from './lib/format.js';
import { readSaved } from './lib/storage.js';
import { driveAvailable, getToken, readKhata } from './drive.js';

const STORE = 'bolkhata.v1';
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const T = {
  hi: { title: 'बोलखाता · दुकान स्क्रीन', sales: 'आज की बिक्री', upiOk: 'UPI मिला', upiStuck: 'UPI अटका', newUdhaar: 'आज नया उधार', totalUdhaar: 'कुल उधार',
    recent: 'अभी-अभी', debtors: 'उधार (सबसे ज़्यादा)', low: 'कम सामान', none: 'कुछ नहीं', cash: 'नकद ग्राहक', paid: 'मिले', udhaar: 'उधार', payment: 'जमा',
    stockIn: 'माल आया', upiIn: 'UPI आया', whose: 'किसका?', bank: 'बैंक चेक', drive: (t) => `☁ Drive · ${t}`, local: 'इसी ब्राउज़र का खाता', connect: '☁ Google Drive से जोड़ें',
    empty: 'अभी कोई एंट्री नहीं। फ़ोन पर बोलिए, यहाँ दिख जाएगा।', st: { confirmed: 'UPI ✔', double: 'UPI ✔✔', waiting: 'UPI ⏳', missing: 'UPI ✖ नहीं आया' }, added: 'उधार जोड़ा' },
  mr: { title: 'बोलखाता · दुकान स्क्रीन', sales: 'आजची विक्री', upiOk: 'UPI मिळाले', upiStuck: 'UPI अडकले', newUdhaar: 'आज नवी उधारी', totalUdhaar: 'एकूण उधारी',
    recent: 'आत्ता-आत्ता', debtors: 'उधारी (सर्वात जास्त)', low: 'कमी माल', none: 'काही नाही', cash: 'रोख ग्राहक', paid: 'मिळाले', udhaar: 'उधारी', payment: 'जमा',
    stockIn: 'माल आला', upiIn: 'UPI आले', whose: 'कोणाचे?', bank: 'बँक तपासणी', drive: (t) => `☁ Drive · ${t}`, local: 'याच ब्राउझरचे खाते', connect: '☁ Google Drive ला जोडा',
    empty: 'अजून नोंद नाही. फोनवर बोला, इथे दिसेल.', st: { confirmed: 'UPI ✔', double: 'UPI ✔✔', waiting: 'UPI ⏳', missing: 'UPI ✖ आला नाही' }, added: 'उधारी जोडली' },
  en: { title: 'BolKhata · Shop screen', sales: "Today's sales", upiOk: 'UPI received', upiStuck: 'UPI pending', newUdhaar: 'New udhaar today', totalUdhaar: 'Total udhaar',
    recent: 'Just now', debtors: 'Udhaar (highest)', low: 'Low stock', none: 'Nothing', cash: 'Walk-in', paid: 'paid', udhaar: 'udhaar', payment: 'Payment',
    stockIn: 'Stock in', upiIn: 'UPI in', whose: 'Whose?', bank: 'Bank check', drive: (t) => `☁ Drive · ${t}`, local: 'Khata in this browser', connect: '☁ Connect Google Drive',
    empty: 'No entries yet. Speak on the phone; it shows here.', st: { confirmed: 'UPI ✔', double: 'UPI ✔✔', waiting: 'UPI ⏳', missing: 'UPI ✖ not received' }, added: 'Udhaar added' },
};

const view = { lang: (() => { try { return ['hi', 'mr', 'en'].includes(localStorage.getItem('bolkhata.lang')) ? localStorage.getItem('bolkhata.lang') : 'hi'; } catch { return 'hi'; } })(),
  state: null, source: 'local', at: null, error: '' };
const t = () => T[view.lang];

function localKhata() {
  try {
    const found = readSaved(localStorage.getItem(STORE));
    return found.kind === 'ok' ? found.state : null;
  } catch { return null; }
}

function entryRow(e, truth) {
  const u = t();
  const s = view.state;
  const lang = view.lang;
  let who = e.customerId ? personName(L.findCustomer(s, e.customerId), lang) : '';
  let what = '';
  let money = '';
  let badge = '';
  if (e.type === 'sale') {
    who = who || u.cash;
    what = e.lines.map((l) => { const it = L.findItem(s, l.itemId); return `${itemName(it, lang)} ${qty(l.q, it?.unit, lang)}`; }).join(', ');
    money = `${rupee(e.total)}${e.udhaar ? ` · <span class="red">${u.udhaar} ${rupee(e.udhaar)}</span>` : ''}`;
  } else if (e.type === 'payment') {
    what = u.payment;
    money = `<span class="green">+${rupee(e.amount)}</span>`;
  } else if (e.type === 'opening_balance') {
    what = u.added;
    money = `<span class="red">${rupee(e.amount)}</span>`;
  } else if (e.type === 'stock_in') {
    who = u.stockIn;
    what = e.lines.map((l) => { const it = L.findItem(s, l.itemId); return `${itemName(it, lang)} ${qty(l.q, it?.unit, lang)}`; }).join(', ');
  } else if (e.type === 'upi_in') {
    const loose = truth.unmatched.some((x) => x.id === e.id);
    who = `${u.upiIn} ${rupee(e.amount)}`;
    what = [e.app, e.payer].filter(Boolean).join(' · ');
    badge = loose ? `<span class="badge waiting">${u.whose}</span>` : '';
  } else if (e.type === 'bank_check') {
    who = u.bank;
  } else return '';
  const st = truth.rows.get(e.id);
  if (st) badge = `<span class="badge ${st.status}">${u.st[st.status]}</span>${st.shared > 1 && st.status !== 'waiting' ? ` <span class="badge waiting">⚠ ${st.shared}</span>` : ''}`;
  // An older entry gets its date too, as in the app: "12 दिस॰ · शाम 5:23".
  const when = L.isSameDay(e.at, new Date()) ? timeOf(e.at, lang) : `${dayOf(e.at, lang)} · ${timeOf(e.at, lang)}`;
  return `<tr class="${e.type}"><td class="time">${esc(when)}</td><td class="who">${esc(who)}</td><td class="what">${esc(what)}</td><td class="money">${money}</td><td>${badge}</td></tr>`;
}

function render() {
  document.documentElement.lang = view.lang;
  const u = t();
  $('title').textContent = u.title;
  document.title = u.title;
  $('langs').innerHTML = ['hi', 'mr', 'en'].map((l) => `<button type="button" data-lang="${l}" ${l === view.lang ? 'aria-current="true"' : ''}>${{ hi: 'हिं', mr: 'मरा', en: 'EN' }[l]}</button>`).join('');
  const connect = $('connect');
  connect.hidden = !driveAvailable() || view.source === 'drive';
  connect.textContent = u.connect;
  $('source').textContent = view.error || (view.source === 'drive' && view.at ? u.drive(timeOf(view.at.toISOString(), view.lang)) : u.local);
  const s = view.state;
  if (!s) { $('main').innerHTML = `<p class="empty">${esc(u.empty)}</p>`; return; }
  const now = new Date();
  const day = L.dayStats(s, now);
  const truth = reconcile(s);
  const stuck = truth.totals.waitingAmount + truth.totals.missingAmount;
  const rows = L.visibleEntries(s, { limit: 14 }).filter((x) => !x.reversed).map((x) => entryRow(x.entry, truth)).join('');
  const debtors = L.topDebtors(s).slice(0, 8).map((d) => `<li><span>${esc(personName(d.customer, view.lang))}</span><b>${rupee(d.paise)}</b></li>`).join('');
  const low = L.lowStock(s).slice(0, 6).map(({ item, q }) => `<li><span>${esc(itemName(item, view.lang))}</span><b>${esc(qty(q, item.unit, view.lang))}</b></li>`).join('');
  $('main').innerHTML = `
    <section class="tiles">
      <div class="tile"><span>${u.sales}</span><b>${rupee(day.sales)}</b></div>
      <div class="tile green"><span>${u.upiOk}</span><b>${rupee(truth.totals.verifiedAmount)}</b></div>
      <div class="tile ${truth.totals.missing ? 'red' : stuck ? 'amber' : ''}"><span>${u.upiStuck}${truth.totals.missing ? ' ✖' : ''}</span><b>${rupee(stuck)}</b></div>
      <div class="tile"><span>${u.newUdhaar}</span><b>${rupee(day.newUdhaar)}</b></div>
      <div class="tile red"><span>${u.totalUdhaar}</span><b>${rupee(L.totalUdhaar(s))}</b></div>
    </section>
    <section class="cols">
      <div class="panel"><h2>${u.recent}</h2>${rows ? `<table>${rows}</table>` : `<p class="empty">${esc(u.empty)}</p>`}</div>
      <div class="side">
        <div class="panel"><h2>${u.debtors}</h2><ul>${debtors || `<li>${u.none}</li>`}</ul></div>
        <div class="panel"><h2>${u.low}</h2><ul>${low || `<li>${u.none}</li>`}</ul></div>
      </div>
    </section>`;
}

async function pullDrive(interactive = false) {
  try {
    await getToken({ interactive });
    const { khata } = await readKhata();
    if (khata) view.state = khata;
    view.source = 'drive';
    view.at = new Date();
    view.error = '';
  } catch (err) {
    if (interactive || view.source === 'drive') view.error = `☁ ${err.message}`;
  }
  render();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.lang) { view.lang = b.dataset.lang; render(); }
  if (b.id === 'connect') pullDrive(true);
});
// Same browser, another tab (the app): show its changes at once.
window.addEventListener('storage', (e) => { if (e.key === STORE && view.source === 'local') { view.state = localKhata(); render(); } });
setInterval(() => { if (view.source === 'drive' && !document.hidden) pullDrive(); }, 10_000);
setInterval(render, 30_000); // times like "2 min ago" and the day's totals roll over

view.state = localKhata();
render();
if (driveAvailable()) pullDrive(false); // works at once if this tab already signed in

// The payments strip under the header, only in the Android app.
//
//   Payment alerts off   ->  one line with a "Turn on" button
//   ✔ ₹90 · PhonePe · 10:42 → Sale (no name)          an alert matched to the khata
//   ? ₹120 · GPay · 10:45 · Sunita Deshmukh — Whose?   money with no sale or payment yet
//   ⏳ / ✖ ₹250 · Sunita — waiting / UPI not received   said with UPI, no alert
//
// It only reads the khata (localStorage) and the alerts kept on the phone, and
// works out every status again each time (pay/reconcile.js). It never writes
// the khata itself: "Add as Sunita's payment" types the sentence into the app's
// own box, so the app reads it back and saves it only after "haan", like any entry.
import { moneyIn } from './alerts.js';
import { reconcile, customerFor } from './reconcile.js';
import { timeOf, personName as nameOf } from '../lib/format.js'; // the app's own: "रात 12:05", Devanagari names

const cap = window.Capacitor;
const plugin = cap && cap.isNativePlatform && cap.isNativePlatform() ? cap.registerPlugin('PaymentAlerts') : null;

const TEXT = {
  hi: {
    title: 'आज UPI', off: 'पेमेंट अलर्ट बंद हैं', turnOn: 'चालू करें',
    onNone: 'पेमेंट अलर्ट चालू हैं। आज अभी कोई UPI नहीं आया।', test: 'टेस्ट अलर्ट',
    walkin: 'बिक्री (बिना नाम)', whose: 'किसका?', hide: 'छुपाएँ', testTag: 'टेस्ट',
    hint: (r) => `बोलिए किसका था, जैसे "सुनीता ने ${r} UPI से दिए", या क्या बिका`,
    claim: (n) => `${n} का जमा करें`, waiting: 'UPI का इंतज़ार', missing: 'UPI नहीं आया',
    more: (n) => `${n} और`, less: 'कम दिखाएँ',
    sentence: (name, r) => `${name} ने ${r} रुपये UPI से दिए`,
  },
  mr: {
    title: 'आज UPI', off: 'पेमेंट अलर्ट बंद आहेत', turnOn: 'चालू करा',
    onNone: 'पेमेंट अलर्ट चालू आहेत. आज अजून UPI आला नाही.', test: 'टेस्ट अलर्ट',
    walkin: 'विक्री (नाव नाही)', whose: 'कोणाचे?', hide: 'लपवा', testTag: 'टेस्ट',
    hint: (r) => `सांगा कोणाचे होते, जसे "सुनीताने ${r} UPI ने दिले", किंवा काय विकले`,
    claim: (n) => `${n} यांचे जमा करा`, waiting: 'UPI ची वाट', missing: 'UPI आला नाही',
    more: (n) => `आणखी ${n}`, less: 'कमी दाखवा',
    sentence: (name, r) => `${name} यांनी ${r} रुपये UPI ने दिले`,
  },
  en: {
    title: 'UPI today', off: 'Payment alerts are off', turnOn: 'Turn on',
    onNone: 'Payment alerts are on. No UPI yet today.', test: 'Test alert',
    walkin: 'Sale (no name)', whose: 'Whose?', hide: 'Hide', testTag: 'test',
    hint: (r) => `Say whose it was, like "Sunita paid ${r} by UPI", or what was sold`,
    claim: (n) => `Add as ${n}'s payment`, waiting: 'waiting for UPI', missing: 'UPI not received',
    more: (n) => `${n} more`, less: 'Show less',
    sentence: (name, r) => `${name} paid ${r} rupees by UPI`,
  },
};

const SHOWN = 3; // rows before "more"
let raws = []; // alerts kept on the phone
let enabled = null; // notification access on? null = unknown
let expanded = false;
let lastHtml = '';
const fed = []; // alerts fed by hand, for testing over USB

function saved(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function store(key, value) {
  try { localStorage.setItem(key, value); } catch { /* a setting not kept is harmless */ }
}
function json(key, fallback) {
  try { return JSON.parse(saved(key)) ?? fallback; } catch { return fallback; }
}

// The language the app is answering in: it marks the page with it (<html lang>)
// on every redraw, also in Auto before anything is said.
const lang = () => {
  const page = document.documentElement && document.documentElement.lang;
  if (['hi', 'mr', 'en'].includes(page)) return page;
  return ['hi', 'mr', 'en'].includes(saved('bolkhata.lang')) ? saved('bolkhata.lang') : 'hi';
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shown = (paise) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const spoken = (paise) => (paise % 100 ? (paise / 100).toFixed(2) : String(paise / 100)); // "120", "1250.50"
const clock = (ms, l) => timeOf(new Date(ms).toISOString(), l);
function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// Everything the strip shows, worked out from the khata and the alerts.
function model() {
  const state = json('bolkhata.v1', null) || { customers: [], entries: [] };
  const hidden = new Set(json('bolkhata.payHidden', []));
  const claims = json('bolkhata.payClaims', {});
  const alerts = moneyIn([...raws, ...fed])
    .filter((a) => !hidden.has(a.key))
    .map((a) => (claims[a.key] ? { ...a, claimedAt: claims[a.key] } : a));
  const now = Date.now();
  const r = reconcile(state, alerts, now);
  const today = startOfToday();
  const entry = new Map((state.entries || []).map((e) => [e.id, e]));
  const customer = new Map((state.customers || []).map((c) => [c.id, c]));
  const rows = [];
  for (const x of r.alerts) {
    if (x.alert.at < today) continue;
    const e = x.entryId ? entry.get(x.entryId) : null;
    rows.push({ at: x.alert.at, kind: x.status === 'matched' ? 'ok' : 'ask', alert: x.alert, who: e ? customer.get(e.customerId) || null : null, fresh: now - x.alert.at < 15000 });
  }
  for (const [id, s] of r.entries) {
    const e = entry.get(id);
    if (s.status === 'received' || !e || Date.parse(e.at) < today) continue;
    rows.push({ at: Date.parse(e.at), kind: s.status, amount: e.type === 'sale' ? e.paid : e.amount, who: customer.get(e.customerId) || null });
  }
  // What needs the shopkeeper first (not received, whose?), then waiting, then
  // done; newest first within each. Only three show before "more".
  const order = { missing: 0, ask: 1, waiting: 2, ok: 3 };
  rows.sort((a, b) => order[a.kind] - order[b.kind] || b.at - a.at);
  return { state, rows, now };
}

function rowHtml(row, T, l, state) {
  if (row.kind === 'ok' || row.kind === 'ask') {
    const a = row.alert;
    const app = `${esc(a.app)}${a.test ? ` (${T.testTag})` : ''}`;
    const head = `${shown(a.amount)} · ${app} · ${clock(a.at, l)}`;
    if (row.kind === 'ok') {
      return `<div class="row ok${row.fresh ? ' fresh' : ''}"><span class="mark">✔</span><div class="what">${head} → ${esc(nameOf(row.who, l) || T.walkin)}</div></div>`;
    }
    const c = customerFor(state, a.payer);
    const acts = c
      ? `<button type="button" data-act="claim" data-key="${esc(a.key)}" data-cid="${esc(c.id)}">${esc(T.claim(nameOf(c, l)))}</button>`
      : `<span class="sub">${esc(T.hint(spoken(a.amount)))}</span>`;
    return `<div class="row ask${row.fresh ? ' fresh' : ''}"><span class="mark">?</span><div class="what">${head}${a.payer ? ` · ${esc(a.payer)}` : ''} — <b>${T.whose}</b>`
      + `<div class="acts">${acts}<button type="button" class="quiet" data-act="hide" data-key="${esc(a.key)}">${T.hide}</button></div></div></div>`;
  }
  const mark = row.kind === 'waiting' ? '⏳' : '✖';
  return `<div class="row ${row.kind}"><span class="mark">${mark}</span><div class="what">${shown(row.amount)} · ${esc(nameOf(row.who, l) || T.walkin)} · ${clock(row.at, l)} — ${row.kind === 'waiting' ? T.waiting : T.missing}</div></div>`;
}

function html() {
  const l = lang();
  const T = TEXT[l];
  const { state, rows } = model();
  const sum = (kind) => rows.filter((r) => r.kind === kind).reduce((s, r) => s + (r.alert ? r.alert.amount : r.amount), 0);
  const test = enabled ? `<button type="button" class="quiet" data-act="test">${T.test}</button>` : '';
  let top = '';
  if (enabled === false) {
    // Off: say so first. Alerts already kept on the phone still show below.
    top = `<div class="sum"><span class="grow">💳 ${T.off}</span><button type="button" data-act="settings">${T.turnOn}</button></div>`;
  } else if (rows.length) {
    // Only the parts that have money in them: received, waiting, whose, missing.
    const parts = [['ok', '✔'], ['waiting', '⏳'], ['ask', '?'], ['missing', '✖']]
      .filter(([kind]) => sum(kind) > 0)
      .map(([kind, mark]) => `${mark} ${shown(sum(kind))}`);
    top = `<div class="sum"><span class="grow">💳 ${T.title}: ${parts.join(' · ')}</span>${test}</div>`;
  } else if (enabled) {
    top = `<div class="sum"><span class="grow">💳 ${T.onNone}</span>${test}</div>`;
  }
  const list = (expanded ? rows : rows.slice(0, SHOWN)).map((r) => rowHtml(r, T, l, state)).join('');
  const more = rows.length > SHOWN
    ? `<button type="button" class="quiet more" data-act="more">${expanded ? T.less : T.more(rows.length - SHOWN)}</button>` : '';
  return top + list + more;
}

function mount() {
  let el = document.getElementById('payPanel');
  if (el) return el;
  const top = document.querySelector('header.top');
  if (!top) return null;
  el = document.createElement('section');
  el.id = 'payPanel';
  el.className = 'pay';
  el.setAttribute('aria-live', 'polite');
  top.after(el);
  document.body.classList.add('has-pay');
  el.addEventListener('click', onClick);
  return el;
}

function render() {
  const el = mount();
  if (!el) return;
  el.hidden = Boolean(document.body?.classList?.contains?.('in-setup')); // not over the setup screens
  const next = html();
  if (next === lastHtml) return; // unchanged: keep the buttons under the finger
  lastHtml = next;
  el.innerHTML = next;
  el.hidden = !next;
}

// The amount to send as a test: the latest sale or payment of the last 5 minutes,
// so the test alert ticks it off; ₹10 if there is none.
function testAmount() {
  const { state, now } = model();
  const recent = (state.entries || []).filter((e) => (e.type === 'sale' || e.type === 'payment') && now - Date.parse(e.at) < 5 * 60 * 1000);
  const e = recent[recent.length - 1];
  const paise = e ? (e.type === 'sale' ? e.paid : e.amount) : 0;
  return paise > 0 ? paise : 1000;
}

async function onClick(ev) {
  const b = ev.target.closest('button[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'settings') await plugin.openSettings().catch(() => {});
  if (act === 'more') expanded = !expanded;
  if (act === 'hide') store('bolkhata.payHidden', JSON.stringify([...json('bolkhata.payHidden', []), b.dataset.key]));
  if (act === 'test') {
    await plugin.testAlert({ title: 'BolKhata test', text: `₹${spoken(testAmount())} received from Test customer` }).catch(() => {});
    setTimeout(refresh, 1500);
  }
  if (act === 'claim') {
    const { state, rows } = model();
    const row = rows.find((r) => r.alert && r.alert.key === b.dataset.key);
    const c = (state.customers || []).find((x) => x.id === b.dataset.cid);
    const input = document.getElementById('typeInput');
    const form = document.getElementById('typeForm');
    if (row && c && input && form) {
      store('bolkhata.payClaims', JSON.stringify({ ...json('bolkhata.payClaims', {}), [row.alert.key]: Date.now() }));
      const l = lang();
      input.value = TEXT[l].sentence(nameOf(c, l), spoken(row.alert.amount));
      form.requestSubmit(); // the app reads it back and waits for "haan"
    }
  }
  lastHtml = '';
  render();
}

// Alerts already passed to the khata, kept across restarts so a payment is never counted twice.
const FED_KEY = 'bolkhata.alertsFed';
const alertKey = (a) => `${a.at || ''}|${a.package || ''}|${a.text || ''}`;
let khataFed = null;
function loadFed() {
  if (khataFed) return khataFed;
  try { const v = localStorage.getItem(FED_KEY); khataFed = v ? new Set(JSON.parse(v)) : null; } catch { khataFed = null; }
  return khataFed;
}
function saveFed() { try { localStorage.setItem(FED_KEY, JSON.stringify([...khataFed].slice(-300))); } catch { /* not kept */ } }
function feedToKhata(a) {
  if (!a || a.package === 'com.bolkhata.app') return;
  const key = alertKey(a);
  if (!loadFed()) khataFed = new Set();
  if (khataFed.has(key)) return;
  khataFed.add(key);
  saveFed();
  window.BolKhata?.onPaymentText?.(JSON.stringify({ source: 'notification', pkg: a.package, title: a.title, text: a.text, at: a.at }));
}

async function refresh() {
  if (!plugin) return;
  try { enabled = Boolean((await plugin.status()).enabled); } catch { enabled = null; }
  try { raws = (await plugin.list()).alerts || []; } catch { /* keep what we had */ }
  // First run of this version: alerts already shown live were fed then, so mark them, don't feed them again.
  if (!loadFed()) { khataFed = new Set(raws.map(alertKey)); saveFed(); }
  else for (const a of raws) feedToKhata(a);
  render();
}

if (plugin) {
  plugin.addListener('alert', (a) => {
    raws.push(a);
    render();
    // Tell the app too, so the khata records the money ("UPI मिला" on the home screen) and the
    // UPI sale it pays is ticked off. The app's own Test alert is left out.
    feedToKhata(a);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); }); // back from Settings
  setInterval(render, 5000); // statuses change with time (new -> whose?, waiting -> missing)
  // The app redraws its page after every save (by voice, typing or a tap), so
  // the strip looks again then, without waiting for the 5-second round.
  const view = document.getElementById('view');
  if (view && window.MutationObserver) {
    let soon = 0;
    new MutationObserver(() => { clearTimeout(soon); soon = setTimeout(render, 200); }).observe(view, { childList: true, subtree: true });
  }
  refresh();
  // For testing over USB: feed an alert as the phone would deliver it.
  window.BolKhataPay = { feed: (raw) => { fed.push(raw); render(); }, refresh, info: () => ({ enabled, kept: raws.length }) };
}

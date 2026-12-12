// BolKhata in the browser: screens, voice, and the link to the conversation engine.
// All shop data stays on this device (localStorage) and is never sent to a server.
// The only thing that leaves the phone is the voice, which Chrome sends to its speech service.

import * as L from './lib/ledger.js';
import { buildSampleState, SAMPLE_CUSTOMERS } from './lib/seed.js';
import { respond, respondParsed, commit, refresh, startEntry } from './lib/dialog.js';
import { aiContext, fromAi } from './lib/ai.js';
import { parseUtterance, parseYesNo } from './lib/parser.js';
import { reconcile } from './lib/reconcile.js';
import { addArrival, bankCheck, moveToUdhaar } from './lib/payments.js';
import { parseSoundbox } from './lib/soundbox.js';
import { parsePaymentAlert } from './lib/alerts.js';
import { parseBankSms } from './lib/sms.js';
import { mergeKhata, remoteIsBehind, newIdTag } from './lib/sync.js';
import { driveAvailable, getToken, readKhata, writeKhata, signOut } from './drive.js';
import { transliterate, hasDevanagari, tidyName } from './lib/text.js';
import { money, rupee, qty, itemName, personName, placeName, timeOf, dayOf, UNIT_LABEL, dateOf, daysUntil } from './lib/format.js';
import { replies } from './lib/replies.js';
import { UI } from './lib/ui-text.js';
import { canListen, hasRecognition, canSpeak, listen, speak, stopSpeaking } from './voice.js';
import { MODES, LANGS, followSpeech } from './lib/lang.js';
import { readSaved } from './lib/storage.js';
import { findCommonItem } from './lib/catalog.js';
import { VERSION } from './version.js';

const STORE = 'bolkhata.v1';
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Open the khata saved on this phone. A khata we cannot read is never overwritten:
//   damaged -> a copy is kept aside first, then a new khata starts;
//   newer   -> saved by a newer BolKhata, so it is left untouched and nothing is saved.
function loadState() {
  const raw = recall(STORE);
  const found = readSaved(raw);
  if (found.kind === 'ok') return { state: addLocalNames(found.state), problem: null };
  const fresh = buildSampleState(new Date());
  if (found.kind === 'empty') {
    saveState(fresh);
    return { state: fresh, problem: null };
  }
  if (found.kind === 'damaged' && keepAside(raw)) {
    saveState(fresh);
    return { state: fresh, problem: 'keptAside' };
  }
  // Newer, or damaged and there was no room to copy it: touch nothing.
  return { state: fresh, problem: found.kind === 'newer' ? 'newer' : 'unreadable' };
}

// Copy an unreadable khata to its own key, so it can still be recovered later.
function keepAside(raw) {
  try {
    localStorage.setItem(`${STORE}.unreadable.${Date.now()}`, raw);
    return true;
  } catch {
    return false;
  }
}

// Shops saved before customers had Devanagari names: fill them in for the sample customers.
function addLocalNames(state) {
  const sample = new Map(SAMPLE_CUSTOMERS.map((c) => [c.name, c]));
  const customers = state.customers.map((c) => (c.nameLocal || !sample.has(c.name)
    ? c
    : { ...c, nameLocal: sample.get(c.name).nameLocal, areaLocal: sample.get(c.name).areaLocal }));
  return { ...state, customers };
}

// Returns false when the khata could not be written (storage full or blocked).
// Never ignore that: an entry kept only in memory is gone when the app closes.
function saveState(state) {
  try {
    localStorage.setItem(STORE, JSON.stringify(state));
    return true;
  } catch (err) {
    console.warn('Khata not saved:', err);
    return false;
  }
}

// Small settings (language, mute). If storage is full or blocked, the app just carries on.
function recall(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function remember(key, value) {
  try { localStorage.setItem(key, value); } catch { /* a setting not kept is harmless */ }
}

// Language mode: 'auto' follows the language spoken; 'hi' / 'mr' / 'en' lock it.
const storedMode = recall('bolkhata.langMode');
const langMode = MODES.includes(storedMode) ? storedMode : 'auto';
const storedLang = recall('bolkhata.lang');
const loaded = loadState();
const app = {
  state: loaded.state,
  pending: null,
  langMode,
  // Auto starts in Hindi: Chrome's Hindi listener also catches English numbers, while its
  // English listener turned Hindi into words like "Rome" (30 Nov).
  lang: langMode !== 'auto' ? langMode : LANGS.includes(storedLang) ? storedLang : 'hi',
  muted: recall('bolkhata.muted') === '1',
  view: 'home',
  status: 'idle',
  heard: '',
  reply: '',
  notice: '',
  unsaved: false, // true while the latest khata is only in memory
  listening: null,
  openCustomer: null,
};
const t = () => UI[app.lang];
// ?demo=1 shows a small panel for stage demos: play a soundbox line, run a bank check.
const DEMO = new URLSearchParams(location.search).has('demo');
// Android's "you can install this app" offer, kept for the 📲 button (see the end of this file).
let installOffer = null;
// A khata we could not read is protected: this session saves nothing over it.
app.locked = loaded.problem === 'newer' || loaded.problem === 'unreadable';
app.problem = loaded.problem;
// If even the first save failed (storage blocked), warn from the start.
app.unsaved = app.locked || recall(STORE) === null;
if (loaded.problem === 'keptAside') app.notice = t().keptAside;

// Save the khata and keep the warning on screen for as long as saving fails.
function persist({ fromDrive = false } = {}) {
  if (!fromDrive) app.state = { ...app.state, savedAt: new Date().toISOString() };
  app.unsaved = app.locked || !saveState(app.state);
  if (!fromDrive) scheduleSync();
  return !app.unsaved;
}

// ---------- Google Drive sync (drive.js talks to Google; sync.js merges) ----------
// Linked once per device. After that: every change is sent within a couple of seconds,
// and the Drive copy is read every 15 seconds, so a second phone or the laptop screen
// sees the same khata.
const DRIVE_KEY = 'bolkhata.driveLinked';
app.drive = { linked: recall(DRIVE_KEY) === '1', status: 'idle', last: null, fileId: null };
let syncTimer = null;
let syncing = null;

function scheduleSync(delay = 1500) {
  if (!app.drive.linked || app.locked || app.drive.status === 'signin') return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(), delay);
}

async function syncNow({ interactive = false } = {}) {
  if (!app.drive.linked || syncing) return syncing;
  syncing = (async () => {
    app.drive.status = 'syncing';
    renderDriveRow();
    try {
      await getToken({ interactive });
      const remote = await readKhata();
      app.drive.fileId = remote.fileId;
      const merged = mergeKhata(app.state, remote.khata);
      if (merged.changed) {
        app.state = merged.state;
        persist({ fromDrive: true });
        render();
      }
      if (remoteIsBehind(app.state, remote.khata)) app.drive.fileId = await writeKhata(app.state, remote.fileId);
      app.drive.status = 'ok';
      app.drive.last = new Date();
    } catch (err) {
      console.warn('Drive sync:', err.message);
      app.drive.status = /signed_out|sign_in|popup|interaction|no_client_id/.test(err.message) ? 'signin' : 'error';
    } finally {
      syncing = null;
      renderDriveRow();
    }
  })();
  return syncing;
}

// The button: sign in, then either open the khata already on Drive or upload this one.
async function connectDrive() {
  try {
    await getToken({ interactive: true });
    const remote = await readKhata();
    if (remote.khata && remote.khata.entries?.length) {
      if (!window.confirm(t().driveAdopt)) return;
      keepAside(JSON.stringify(app.state));
      app.state = { ...remote.khata, idTag: newIdTag() };
    } else {
      app.state = { ...app.state, idTag: app.state.idTag || newIdTag() };
    }
    app.drive.linked = true;
    remember(DRIVE_KEY, '1');
    persist({ fromDrive: true });
    render();
    await syncNow();
  } catch (err) {
    console.warn('Drive connect:', err.message);
    app.drive.status = 'error';
    renderDriveRow();
  }
}

function disconnectDrive() {
  app.drive = { linked: false, status: 'idle', last: null, fileId: null };
  remember(DRIVE_KEY, '0');
  signOut();
  renderDriveRow();
}

function driveRowHtml() {
  if (!driveAvailable()) return '';
  const u = t();
  const d = app.drive;
  if (!d.linked) return `<div class="drive-row"><button type="button" class="drive-btn" data-action="drive-connect">☁ ${esc(u.driveConnect)}</button></div>`;
  const label = d.status === 'syncing' ? u.driveSyncing : d.status === 'error' ? u.driveError : d.status === 'signin' ? '' : `${u.driveOn}${d.last ? ` · ${u.driveLast(timeOf(d.last.toISOString(), app.lang))}` : ''}`;
  const again = d.status === 'signin' || d.status === 'error' ? `<button type="button" class="drive-btn" data-action="drive-sync">☁ ${esc(u.driveAgain)}</button>` : '';
  return `<div class="drive-row"><span class="drive-status ${d.status}">☁ ${esc(label)}</span>${again}
    <a class="drive-link" href="screen.html" target="_blank" rel="noopener">${esc(u.driveScreen)} ↗</a>
    <button type="button" class="drive-off" data-action="drive-off">${esc(u.driveOff)}</button></div>`;
}

function renderDriveRow() {
  const row = document.querySelector('.drive-slot');
  if (row) row.innerHTML = driveRowHtml();
}

setInterval(() => { if (app.drive.linked && !document.hidden && app.drive.status !== 'signin') syncNow(); }, 15_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSync(300); });
if (app.drive.linked) scheduleSync(500); // on opening: fetch what other devices added


// Why nothing was saved, in the given language.
function notSavedText(lang = app.lang) {
  if (app.problem === 'newer') return UI[lang].newerKhata;
  if (app.problem === 'unreadable') return UI[lang].unreadableKhata;
  return UI[lang].notSaved;
}

// ---------- rendering ----------

function render() {
  document.documentElement.lang = app.lang;
  renderHeader();
  renderView();
  renderSheet();
  renderDock();
  renderTabs();
}

// One icon set: 24px grid, 1.8 stroke, round joins. Drawn here, no emoji.
const svg = (d) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  khata: svg('<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7.5h6M9 11h6"/>'),
  people: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.6.8 2.7 2.5 3 5.2"/>'),
  box: svg('<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9"/>'),
  calendar: svg('<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
  sound: svg('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
  edit: svg('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
  muted: svg('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5m0-5-5 5"/>'),
};

function renderHeader() {
  document.querySelector('.brand h1').textContent = t().title;
  $('tagline').textContent = t().tagline;
  // One language button; its menu lists Auto and the three languages.
  const names = { hi: 'हिन्दी', mr: 'मराठी', en: 'English' };
  $('langNow').textContent = app.langMode === 'auto' ? t().auto : names[app.langMode];
  $('langBtn').setAttribute('aria-label', `${t().language}: ${$('langNow').textContent}`);
  document.querySelectorAll('#langMenu [data-lang]').forEach((b) => {
    b.setAttribute('aria-checked', String(b.dataset.lang === app.langMode));
    if (b.dataset.lang === 'auto') b.innerHTML = `${t().auto}<small>${esc(t().autoHint)}</small>`;
  });
  const install = $('install');
  install.hidden = !installOffer;
  install.title = t().install;
  install.setAttribute('aria-label', t().install);
  const mute = $('mute');
  mute.innerHTML = app.muted ? ICON.muted : ICON.sound;
  mute.setAttribute('aria-pressed', String(app.muted));
  mute.title = app.muted ? t().unmute : t().mute;
  mute.setAttribute('aria-label', mute.title);
  $('offline').hidden = navigator.onLine;
  $('offline').textContent = t().offline;
  $('typeInput').placeholder = t().typePlaceholder;
  $('typeSend').textContent = t().send;
}

function lineSummary(lines) {
  return lines.map((l) => {
    const item = L.findItem(app.state, l.itemId);
    return `${itemName(item, app.lang)} ${qty(l.q, item.unit, app.lang)}`;
  }).join(', ');
}

function entryHtml({ entry: e, reversed }) {
  const s = app.state;
  const u = t();
  if (e.type === 'upi_in' || e.type === 'bank_check') return arrivalHtml(e, reversed);
  const who = e.customerId ? personName(L.findCustomer(s, e.customerId), app.lang)
    : e.type === 'stock_in' ? u.stockIn : e.type === 'stock_adjust' ? u.stockCountEntry : e.type === 'sale' ? u.cash : '';
  const counted = e.type === 'stock_adjust' ? L.findItem(s, e.itemId) : null;
  const what = e.lines ? lineSummary(e.lines) : counted ? `${itemName(counted, app.lang)} ${qty(e.counted, counted.unit, app.lang)}` : '';
  let badges = '';
  if (e.type === 'sale') {
    badges += `<span class="badge">${u.total} ${rupee(e.total)}</span>`;
    if (e.paid) badges += `<span class="badge green">${u.paid} ${rupee(e.paid)}</span>`;
    if (e.udhaar) badges += `<span class="badge red">${u.udhaar} ${rupee(e.udhaar)}</span>`;
  } else if (e.type === 'payment') {
    badges += `<span class="badge green">${u.payment} ${rupee(e.amount)}</span>`;
  } else if (e.type === 'opening_balance') {
    badges += `<span class="badge red">${u.udhaar} ${rupee(e.amount)}</span>`;
  } else if (e.type === 'stock_in' && (e.cost || e.supplier || e.expiry)) {
    if (e.cost) badges += `<span class="badge">${u.cost} ${rupee(e.cost)}</span>`;
    if (e.supplier) badges += `<span class="badge">${esc(u.fromWho(e.supplier))}</span>`;
    if (e.expiry) badges += `<span class="badge${daysUntil(e.expiry) <= 30 ? ' red' : ''}">${u.expiry} ${esc(dateOf(e.expiry, app.lang))}</span>`;
  } else if (counted) {
    badges += `<span class="badge${e.q < 0 ? ' red' : ''}">${e.q < 0 ? '−' : '+'}${qty(Math.abs(e.q), counted.unit, app.lang)}</span>`;
  }
  if (reversed) badges += `<span class="badge">${u.reversed}</span>`;
  if (e.replaces) badges += `<span class="badge">${u.replaced}</span>`;
  // Payment truth: did the UPI money really arrive?
  const truth = !reversed && app.truth?.rows.get(e.id);
  let action = '';
  if (truth) {
    const label = { confirmed: u.stConfirmed, double: u.stDouble, waiting: u.stWaiting, missing: u.stMissing }[truth.status];
    badges += `<span class="badge status-${truth.status}">${esc(label)}</span>`;
    // Two UPI sales of the same amount and one payment: the oldest got it, but say so.
    if (truth.shared > 1 && truth.status !== 'waiting') badges += `<span class="badge status-waiting">${esc(u.sameAmount(truth.shared))}</span>`;
    if (truth.status === 'missing' && e.customerId) action = `<button type="button" class="chase" data-action="to-udhaar" data-entry="${e.id}">${esc(u.toUdhaar)}</button>`;
  }
  const today = L.isSameDay(e.at, new Date());
  const when = today ? timeOf(e.at, app.lang) : `${dayOf(e.at, app.lang)} · ${timeOf(e.at, app.lang)}`;
  return `<article class="entry kind-${e.type}${reversed ? ' reversed' : ''}">
    <div class="row"><span class="who">${esc(who)}</span><span class="when">${esc(when)}</span></div>
    ${what ? `<div class="what">${esc(what)}</div>` : ''}
    <div class="badges">${badges}</div>${action}
    ${e.heard ? `<div class="heard">“${esc(e.heard)}”</div>` : ''}
  </article>`;
}

// Money that came in (soundbox, payment alert, bank SMS), and bank checks.
function arrivalHtml(e, reversed) {
  const u = t();
  const when = timeOf(e.at, app.lang);
  if (e.type === 'bank_check') {
    return `<article class="entry kind-bank_check${reversed ? ' reversed' : ''}"><div class="row"><span class="who">${esc(u.bankCheckRow)}</span><span class="when">${esc(when)}</span></div></article>`;
  }
  const loose = app.truth?.unmatched.some((x) => x.id === e.id);
  const via = [e.app, e.payer].filter(Boolean).join(' · ');
  return `<article class="entry kind-upi_in${loose ? ' loose' : ''}${reversed ? ' reversed' : ''}">
    <div class="row"><span class="who">${esc(u.upiIn)} ${rupee(e.amount)}</span><span class="when">${esc(when)}</span></div>
    ${via ? `<div class="what">${esc(via)}</div>` : ''}
    <div class="badges"><span class="badge">${esc(u.sources[e.source] || e.source)}</span>${loose ? `<span class="badge status-waiting">${esc(u.whose)}</span>` : ''}</div>
  </article>`;
}

const emptyHtml = () => `<p class="empty">${t().noEntries}</p>`;

function homeView() {
  const s = app.state;
  const u = t();
  const day = L.dayStats(s, new Date());
  const low = L.lowStock(s);
  // Examples show on first open, and again whenever a sentence was not understood.
  // An empty khata: the examples name the sample shop's people and items, so show how to start instead.
  const empty = !s.items.length && !s.customers.length;
  const examples = empty
    ? `<div class="examples start"><p><b>${u.startTitle}</b></p><ol>${[u.startStock, u.startCustomer, u.startSale].map((x) => `<li>${esc(x)}</li>`).join('')}</ol></div>`
    : app.reply && !app.showExamples ? '' : `<div class="examples"><p>${u.tryThese}</p>${u.examples.map((x, i) => `<button type="button" class="chip" data-example="${i}">${esc(x)}</button>`).join('')}</div>`;
  const recent = L.visibleEntries(s, { limit: 5 });
  const tot = app.truth?.totals || { verifiedAmount: 0, waitingAmount: 0, missingAmount: 0, missing: 0 };
  const stuck = tot.waitingAmount + tot.missingAmount;
  // The truth bar: what was sold, how much UPI really arrived, and how much hasn't.
  return `${DEMO ? demoPanelHtml() : ''}<div class="stats">
      <button type="button" class="stat" data-go="today"><span class="label">${u.todaySales}</span><span class="value">${rupee(day.sales)}</span></button>
      <button type="button" class="stat green" data-go="today"><span class="label">${u.upiOk}</span><span class="value">${rupee(tot.verifiedAmount)}</span></button>
      <button type="button" class="stat${tot.missing ? ' red' : stuck ? ' amber' : ''}" data-go="today"><span class="label">${u.upiStuck}</span><span class="value">${rupee(stuck)}</span></button>
    </div>
    ${examples}
    <h2>${u.recent}</h2>
    <div class="list">${recent.map(entryHtml).join('') || emptyHtml()}</div>
    <div class="drive-slot">${driveRowHtml()}</div>
    <div class="reset-row">
      <button type="button" class="reset" data-action="reset">${u.reset}</button>
      <button type="button" class="reset" data-action="empty">${u.empty}</button>
    </div>`;
}

function customersView() {
  const s = app.state;
  const u = t();
  const bal = L.balances(s);
  const people = [...s.customers].sort((a, b) => bal.get(b.id) - bal.get(a.id) || personName(a, app.lang).localeCompare(personName(b, app.lang)));
  const addBox = `<details class="add-box"><summary>${u.addCustomer}</summary>
    <form class="add-item add-person" id="addCustomer" autocomplete="off">
      <input name="name" required placeholder="${esc(u.customerName)}" aria-label="${esc(u.customerName)}">
      <input name="area" placeholder="${esc(u.areaOptional)}" aria-label="${esc(u.areaOptional)}">
      <input name="phone" type="tel" inputmode="numeric" placeholder="${esc(u.phoneOptional)}" aria-label="${esc(u.phoneOptional)}">
      <button type="submit">${u.add}</button>
    </form></details>`;
  return `<h2>${u.tabs.customers} · ${u.totalUdhaar} ${rupee(L.totalUdhaar(s))}</h2>${addBox}<div class="list">${people.map((c) => {
    const b = bal.get(c.id);
    const text = b > 0 ? rupee(b) : b < 0 ? `${u.advance} ${rupee(-b)}` : u.owesNothing;
    const open = app.openCustomer === c.id;
    const remind = open && b > 0
      ? `<a class="remind" target="_blank" rel="noopener" href="https://wa.me/${c.phone ? `91${c.phone}` : ''}?text=${encodeURIComponent(u.remindText(personName(c, app.lang), money(b)))}">${u.remind}</a>`
      : '';
    const history = open ? `<div class="history">${L.visibleEntries(s, { customerId: c.id, limit: 20 }).map(entryHtml).join('') || emptyHtml()}</div>` : '';
    return `<button type="button" class="person${open ? ' open' : ''}" data-customer="${c.id}" aria-expanded="${open}">
        <span><span class="name">${esc(personName(c, app.lang))}</span><br><span class="area">${esc(placeName(c, app.lang))}</span></span>
        <span class="bal ${b > 0 ? 'red' : 'green'}">${text}</span>
      </button>${remind}${history}`;
  }).join('')}</div>`;
}

function stockView() {
  const s = app.state;
  const u = t();
  const levels = L.stockLevels(s);
  const ratio = (it) => levels.get(it.id) / Math.max(it.reorderAt * L.Q, 1);
  const items = [...s.items].sort((a, b) => ratio(a) - ratio(b));
  const rows = items.map((it) => {
    const q = levels.get(it.id);
    const low = q <= it.reorderAt * L.Q;
    const unit = UNIT_LABEL[it.unit][app.lang];
    const last = L.lastPurchase(s, it.id);
    const margin = last ? it.price - last.perUnit : 0;
    const bought = last ? `<div class="sub">${u.buy} ${rupee(last.perUnit)}/${unit} · ${margin >= 0 ? u.margin : u.loss} ${rupee(Math.abs(margin))}${last.supplier ? ` · ${esc(u.fromWho(last.supplier))}` : ''}</div>` : '';
    const ex = q > 0 ? L.latestExpiry(s, it.id) : null;
    const days = ex ? daysUntil(ex.expiry) : null;
    const expiry = ex ? `<div class="sub${days <= 30 ? ' expiring' : ''}">${u.expiry} ${esc(dateOf(ex.expiry, app.lang))}${days < 0 ? ` · ${u.expired}` : days <= 30 ? ` · ${u.expiresIn(days)}` : ''}</div>` : '';
    return `<div class="stock-item${low ? ' low' : ''}">
      <div><div class="name">${esc(itemName(it, app.lang))}</div>
      <div class="sub">${u.price} ${rupee(it.price)}/${unit}${it.reorderAt ? ` · ${u.reorderAt} ${qty(it.reorderAt * L.Q, it.unit, app.lang)}` : ''}</div>${bought}${expiry}</div>
      <div class="left">${qty(q, it.unit, app.lang)}</div>
      <button type="button" class="edit-btn" data-edit-item="${it.id}" aria-label="${esc(u.edit)}" title="${esc(u.edit)}">${ICON.edit}</button>
    </div>${app.editItem === it.id ? `
    <form class="add-item edit-item" id="editItem" data-item="${it.id}" autocomplete="off">
      <label>${u.price} ₹/${unit}<input name="price" type="number" inputmode="decimal" min="0.01" step="any" required value="${it.price / 100}"></label>
      <label>${u.count} (${unit})<input name="count" type="number" inputmode="decimal" min="0" step="any" required value="${q / L.Q}"></label>
      <button type="submit">${u.saveShort}</button>
    </form>` : ''}`;
  }).join('');
  const byName = [...s.items].sort((a, b) => itemName(a, app.lang).localeCompare(itemName(b, app.lang)));
  const pre = app.prefill || {};
  const choose = byName.map((it) => `<option value="${it.id}"${it.id === pre.itemId ? ' selected' : ''}>${esc(itemName(it, app.lang))} (${UNIT_LABEL[it.unit][app.lang]})</option>`).join('');
  // A heard or typed name we know: show it in the screen's language, with its usual unit.
  const known = pre.name ? findCommonItem(pre.name) : null;
  const newName = known ? itemName(known, app.lang) : pre.name || '';
  const unitOptions = L.UNITS.map((x) => `<option value="${x}"${known && known.unit === x ? ' selected' : ''}>${UNIT_LABEL[x][app.lang]}</option>`).join('');
  const qValue = pre.q ? String(pre.q / L.Q) : '';
  return `<h2>${u.tabs.stock}</h2>
    <details class="add-box"${pre.itemId ? ' open' : ''}><summary>${u.stockArrived}</summary>
    <form class="add-item" id="stockIn" autocomplete="off">
      <select name="stockItem" required aria-label="${u.item}"><option value="">${u.chooseItem}</option>${choose}</select>
      <input name="q" type="number" inputmode="decimal" min="0.001" step="any" required placeholder="${esc(u.quantity)}" aria-label="${esc(u.quantity)}" value="${esc(qValue)}">
      <input name="cost" type="number" inputmode="decimal" min="0" step="any" placeholder="₹" aria-label="${esc(u.cost)}">
      <input name="supplier" class="wide" autocomplete="off" placeholder="${esc(u.supplierPlaceholder)}" aria-label="${esc(u.supplier)}">
      <label class="wide date-label">${u.expiryOptional}<input name="expiry" type="date"></label>
      <button type="submit">${u.next}</button>
    </form></details>
    <details class="add-box"${pre.name ? ' open' : ''}><summary>${u.addItem}</summary>
    <form class="add-item" id="addItem" autocomplete="off">
      <input name="name" required placeholder="${u.itemName}" aria-label="${u.itemName}" value="${esc(newName)}">
      <select name="unit" aria-label="${u.unit}">${unitOptions}</select>
      <input name="price" type="number" inputmode="decimal" min="0.5" step="0.5" required placeholder="₹" aria-label="${u.price}">
      <button type="submit">${u.add}</button>
    </form></details>
    <div class="list">${rows}</div>`;
}

function todayView() {
  const s = app.state;
  const u = t();
  const now = new Date();
  const day = L.dayStats(s, now);
  const list = L.visibleEntries(s).filter((v) => L.isSameDay(v.entry.at, now));
  return `<div class="stats">
      <div class="stat"><span class="label">${u.todaySales}</span><span class="value">${rupee(day.sales)}</span></div>
      <div class="stat"><span class="label">${u.cashIn}</span><span class="value">${rupee(day.cash)}</span></div>
      <div class="stat red"><span class="label">${u.newUdhaar}</span><span class="value">${rupee(day.newUdhaar)}</span></div>
    </div>
    <h2>${u.entriesToday} · ${day.saleCount} ${u.saleCount}, ${day.paymentCount} ${u.paymentCount}</h2>
    <div class="list">${list.map(entryHtml).join('') || emptyHtml()}</div>
    <p class="version" title="${esc(VERSION.commit)}">${versionText(u)}</p>`;
}

// "ऐप अपडेट: 30 नव॰, सुबह 8:30" on the live link; "local copy" when run on a laptop.
// The commit code is kept only as a tooltip: it means nothing to a shopkeeper.
function versionText(u) {
  if (!VERSION.commit) return `${u.version}: ${u.localCopy}`;
  return `${u.version}: ${dayOf(VERSION.built, app.lang)}, ${timeOf(VERSION.built, app.lang)}`;
}

function renderView() {
  app.truth = reconcile(app.state);
  const views = { home: homeView, customers: customersView, stock: stockView, today: todayView };
  // Pinned at the top of every screen: a newer version to load, and the red "not saved" bar.
  const update = app.updateReady ? `<button type="button" class="update-bar" data-action="reload">${esc(t().updateReady)}</button>` : '';
  const warning = app.unsaved ? `<div class="save-warning" role="alert">${esc(notSavedText())}</div>` : '';
  const bars = update + warning;
  $('view').innerHTML = (bars ? `<div class="top-bars">${bars}</div>` : '') + views[app.view]();
}

function renderTabs() {
  const icons = { home: ICON.khata, customers: ICON.people, stock: ICON.box, today: ICON.calendar };
  $('tabs').innerHTML = Object.entries(t().tabs).map(([key, label]) =>
    `<button type="button" data-tab="${key}" ${app.view === key ? 'aria-current="page"' : ''}><span class="tab-ico" aria-hidden="true">${icons[key]}</span>${label}</button>`).join('');
}

function renderDock() {
  const u = t();
  const parts = [];
  if (app.notice) parts.push(`<div class="notice">${esc(app.notice)}</div>`);
  if (app.heard) parts.push(`<div class="bubble heard"><small>${u.heard}</small>${esc(app.heard)}</div>`);
  if (app.reply) parts.push(`<div class="bubble reply">${esc(app.reply)}</div>`);
  if (app.pending?.kind === 'ask') parts.push(`<button type="button" class="ask-cancel" data-action="cancel">${u.cancelQuestion}</button>`);
  const talk = $('talk');
  talk.innerHTML = parts.join('');
  talk.scrollTop = talk.scrollHeight;
  const mic = $('mic');
  mic.dataset.status = app.status;
  mic.disabled = !hasRecognition();
  mic.setAttribute('aria-label', u.status[app.status]);
  $('status').textContent = hasRecognition() ? u.status[app.status] : u.noMic;
}

// ---------- the confirm card ----------

function customerOptions(req, allowCash) {
  const u = t();
  const selected = req.customer?.status === 'matched' ? req.customer.id : req.customer?.status === 'new' ? 'new' : '';
  let html = allowCash ? `<option value="">${u.noCustomer}</option>` : '<option value="">—</option>';
  if (req.customer?.status === 'new') html += `<option value="new" selected>${esc(((app.lang !== 'en' && req.customer.local) || req.customer.name || '…'))} (${u.newCustomerTag})</option>`;
  const byName = (a, b) => personName(a, app.lang).localeCompare(personName(b, app.lang));
  for (const c of [...app.state.customers].sort(byName)) {
    const place = placeName(c, app.lang);
    html += `<option value="${c.id}"${c.id === selected ? ' selected' : ''}>${esc(personName(c, app.lang))}${place ? ` · ${esc(place)}` : ''}</option>`;
  }
  html += `<option value="type">${u.typeName}</option>`;
  return html;
}

// A name typed on the card. Typed in Devanagari, it is kept as typed for Hindi and
// Marathi screens, with Latin letters made from it for English. Typed in Latin, it is kept.
// A name that is already in the khata picks that customer instead of making a second one.
function typedCustomer(text) {
  const clean = String(text || '').trim().replace(/\s+/g, ' ');
  const latin = hasDevanagari(clean) ? tidyName(transliterate(clean)) : tidyName(clean);
  const same = clean && app.state.customers.find((c) => c.name.toLowerCase() === latin.toLowerCase() || (c.nameLocal && c.nameLocal === clean));
  if (same) return { status: 'matched', id: same.id };
  return { status: 'new', name: latin, local: hasDevanagari(clean) ? clean : '' };
}

// Supplier and expiry typed on a delivery's card. Like the name box, no redraw: they do not
// change any total, and a redraw could swallow a tap on Save.
function applyDeliveryDetails() {
  const supplier = $('cardSupplier');
  const expiry = $('cardExpiry');
  if (!app.pending || (!supplier && !expiry)) return;
  const req = { ...app.pending.req };
  if (supplier) req.supplier = supplier.value.trim().replace(/\s+/g, ' ') || null;
  if (expiry) req.expiry = expiry.value || null;
  app.pending = refresh(app.state, { ...app.pending, req, idle: true });
}

// Use what is in the name box. The card is not redrawn here: redrawing while the
// shopkeeper taps Save could swallow the tap. Errors show on the next redraw or on Save.
function applyTypedName(value) {
  const req = structuredClone(app.pending.req);
  req.customer = typedCustomer(value);
  app.pending = refresh(app.state, { ...app.pending, req, idle: true });
  // Save is disabled while the name is empty: switch it on as soon as a name is typed.
  const save = document.querySelector('#sheet [data-action="save"]');
  if (save) save.disabled = !app.pending.draft;
  const error = document.querySelector('#sheet .card-error');
  if (error) error.hidden = Boolean(app.pending.draft);
  const c = app.pending.req.customer;
  const option = document.querySelector('#cardCustomer option[value="new"]');
  if (option && c?.status === 'new') option.textContent = `${(app.lang !== 'en' && c.local) || c.name || '…'} (${t().newCustomerTag})`;
  // A typed name that is already a customer: show that customer in the list.
  if (c?.status === 'matched') $('cardCustomer').value = c.id;
}

function renderSheet() {
  const sheet = $('sheet');
  let p = app.pending;
  const open = Boolean(p && p.kind === 'confirm');
  document.body.classList.toggle('card-open', open);
  if (!open) {
    sheet.hidden = true;
    sheet.innerHTML = '';
    return;
  }
  if (!p.draft && !p.error && p.req.intent !== 'remove') p = app.pending = refresh(app.state, p);
  const u = t();
  const { req, draft: d } = p;
  // Fixing the last entry: balances on the card leave the old entry out.
  const s = req.correctionOf ? L.withoutEntry(app.state, req.correctionOf) : app.state;
  sheet.hidden = false;

  if (req.intent === 'remove') {
    sheet.innerHTML = `<h3>${u.removeTitle}</h3><p>${esc(app.reply)}</p>${actionsHtml(true)}`;
    return;
  }

  let html = `<h3>${u.confirmTitle}</h3>${req.heard ? `<p class="heard">“${esc(req.heard)}”</p>` : ''}`;
  // The money comes first, so the numbers to check are seen without scrolling the card.
  if (d && req.intent === 'sale') html += `<div class="totals"><div>${u.total}<b>${rupee(d.total)}</b></div><div>${u.paid}<b>${rupee(d.paid)}</b></div><div class="${d.udhaar ? 'red' : ''}">${u.udhaar}<b>${rupee(d.udhaar)}</b></div></div>`;
  if (d && req.intent === 'payment') html += `<div class="totals"><div>${u.after}<b>${rupee(L.balanceOf(s, d.customerId) - d.amount)}</b></div></div>`;
  // Udhaar said by voice ("Sunita ka 300 udhaar likh do"): the amount and what they will owe.
  if (d && req.intent === 'udhaar_add') html += `<div class="totals"><div class="red">${u.udhaar}<b>${rupee(d.amount)}</b></div><div>${u.after}<b>${rupee(L.balanceOf(s, d.customerId) + d.amount)}</b></div></div>`;
  if (req.intent !== 'stock_in') {
    html += `<div class="field"><label for="cardCustomer">${u.customer}</label><select id="cardCustomer" data-field="customer">${customerOptions(req, req.intent === 'sale')}</select>`;
    if (req.customer?.status === 'new') {
      const shown = (app.lang !== 'en' && req.customer.local) || req.customer.name || '';
      html += `<input id="cardNewName" type="text" data-field="newName" value="${esc(shown)}" placeholder="${esc(u.namePlaceholder)}" autocomplete="off" enterkeyhint="done">`;
    }
    html += '</div>';
  }
  if (req.intent === 'sale' || req.intent === 'stock_in') {
    html += `<div class="lines-head">${u.item} · ${u.quantity}</div>`;
    req.lines.forEach((l, i) => {
      const item = l.itemId ? L.findItem(s, l.itemId) : null;
      const priced = d?.lines?.[i];
      // A new item (said by voice, price asked) is not in the list until Save: show it by name.
      const unit = item ? UNIT_LABEL[item.unit][app.lang] : l.newItem ? UNIT_LABEL[l.newItem.unit][app.lang] : '';
      const first = l.newItem && !l.itemId
        ? `<option value="" selected>${esc(itemName({ names: l.newItem.names }, app.lang))} (${u.newCustomerTag})</option>`
        : `<option value="">${u.chooseItem}</option>`;
      const value = priced ? priced.q / L.Q : l.q != null ? l.q / L.Q : '';
      const options = s.items.map((it) => `<option value="${it.id}"${it.id === l.itemId ? ' selected' : ''}>${esc(itemName(it, app.lang))}</option>`).join('');
      html += `<div class="line">
        <select data-field="item" data-i="${i}" aria-label="${u.item}">${first}${options}</select>
        <input type="number" inputmode="decimal" step="0.25" min="0" data-field="q" data-i="${i}" value="${value}" placeholder="${esc(unit)}" aria-label="${u.quantity} ${esc(unit)}">
        <span class="amt">${priced && req.intent === 'sale' ? rupee(priced.amount) : esc(unit)}</span>
      </div>`;
    });
  }
  if (req.intent === 'sale') {
    const paidValue = d ? d.paid / 100 : req.paidMode === 'amount' ? req.paid / 100 : req.paidMode === 'none' ? 0 : '';
    html += `<div class="paid-row">
        <div class="field"><label for="cardPaid">${u.paid} (₹)</label><input id="cardPaid" type="number" inputmode="decimal" min="0" data-field="paid" value="${paidValue}"></div>
        <button type="button" class="quick" data-action="paid-all">${u.allPaid}</button>
        <button type="button" class="quick" data-action="paid-none">${u.allUdhaar}</button>
      </div>`;
  }
  if (req.intent === 'payment' || req.intent === 'udhaar_add') {
    html += `<div class="field"><label for="cardAmount">${u.amount} (₹)</label><input id="cardAmount" type="number" inputmode="decimal" min="0" data-field="amount" value="${req.amount != null ? req.amount / 100 : ''}"></div>`;
  }
  if (req.intent === 'stock_in') {
    html += `<div class="field"><label for="cardCost">${u.cost} (₹)</label><input id="cardCost" type="number" inputmode="decimal" min="0" data-field="cost" value="${req.cost != null ? req.cost / 100 : ''}"></div>`;
    html += `<div class="field"><label for="cardSupplier">${u.supplier}</label><input id="cardSupplier" type="text" data-field="supplier" autocomplete="off" placeholder="${esc(u.supplierPlaceholder)}" value="${esc(req.supplier || '')}"></div>`;
    html += `<div class="field"><label for="cardExpiry">${u.expiryOptional}</label><input id="cardExpiry" type="date" data-field="expiry" value="${esc(req.expiry || '')}"></div>`;
  }
  if (!d) html += `<p class="card-error">${u.errors[p.error] || u.errors.error}</p>`;
  html += actionsHtml(Boolean(d));
  sheet.innerHTML = html;
}

function actionsHtml(canSave) {
  const u = t();
  return `<div class="actions">
    <button type="button" class="btn-save" data-action="save"${canSave ? '' : ' disabled'}>${u.save}</button>
    <button type="button" class="btn-cancel" data-action="cancel">${u.cancel}</button>
  </div>`;
}

function editCard(mutate) {
  const req = structuredClone(app.pending.req);
  mutate(req);
  app.pending = refresh(app.state, { ...app.pending, req, idle: true });
  renderSheet();
}

function onCardChange(event) {
  const el = event.target;
  const field = el.dataset.field;
  if (!field || !app.pending) return;
  if (field === 'newName') {
    applyTypedName(el.value);
    return;
  }
  if (field === 'supplier' || field === 'expiry') {
    applyDeliveryDetails();
    return;
  }
  if (field === 'customer' && el.value === 'type') {
    editCard((req) => { req.customer = { status: 'new', name: '', local: '' }; });
    $('cardNewName')?.focus();
    return;
  }
  const i = Number(el.dataset.i);
  const num = parseFloat(el.value);
  editCard((req) => {
    if (field === 'customer') req.customer = el.value === '' ? null : el.value === 'new' ? req.customer : { status: 'matched', id: el.value };
    if (field === 'item') req.lines[i] = { ...req.lines[i], itemId: el.value || null, spoken: '' };
    if (field === 'q') req.lines[i] = { ...req.lines[i], q: num > 0 ? Math.round(num * L.Q) : null, amount: null };
    if (field === 'item' || field === 'q') req.billTotal = null; // the bill said was for the old goods
    if (field === 'paid' && num >= 0) Object.assign(req, { paidMode: num === 0 ? 'none' : 'amount', paid: Math.round(num * 100) });
    if (field === 'amount') req.amount = num > 0 ? Math.round(num * 100) : null;
    if (field === 'cost') req.cost = num >= 0 ? Math.round(num * 100) : null;
  });
}

// ---------- talking ----------

function applyOutcome(out, { follow = true } = {}) {
  const followed = follow ? followSpeech(app.langMode, app.lang, out) : app.lang;
  if (followed !== app.lang) {
    app.lang = followed;
    remember('bolkhata.lang', followed);
  }
  const changed = out.state !== app.state;
  app.state = out.state;
  app.pending = out.pending;
  app.reply = out.say;
  app.showExamples = Boolean(out.notUnderstood);
  // Auto mode stuck on English and the sentence made no sense: listen in Hindi next time.
  if (out.notUnderstood && app.langMode === 'auto' && app.lang === 'en') { app.lang = 'hi'; remember('bolkhata.lang', 'hi'); }
  if (out.notUnderstood && !app.pending) app.view = 'home';
  // "लिख दिया" would be untrue if the khata could not be written: say so instead.
  if (changed && !persist() && out.saved) app.reply = notSavedText(out.lang || app.lang);
  if (out.show && !out.saved) {
    app.view = out.show.view;
    if (out.show.customerId) app.openCustomer = out.show.customerId;
  }
  render();
  return app.reply;
}

async function sayAloud(text, lang) {
  if (app.muted || !canSpeak() || !text) {
    app.status = 'idle';
    renderDock();
    return;
  }
  app.status = 'speaking';
  renderDock();
  await speak(text, lang);
  app.status = 'idle';
  renderDock();
}

// Chrome gives up to three guesses. With nothing in progress, use the first
// guess that makes sense ("cheeni" heard as "chini" or "Cheeni").
function pickBest(guesses) {
  if (app.pending || guesses.length === 1) return guesses[0];
  return guesses.find((g) => parseUtterance(g, app.state).intent !== 'unknown') || guesses[0];
}

// follow: false for the example buttons. Tapping an example is not choosing a
// language, so the reply stays in the language on screen and nothing switches.
async function handleUtterance(text, { voice, follow = true }) {
  const heard = String(text || '').trim();
  if (!heard) return;
  app.heard = heard;
  app.notice = '';
  if (app.udhaarOffer && !app.pending && await answerUdhaarOffer(heard)) return;
  app.status = 'thinking';
  renderDock();
  let out;
  const wasIdle = !app.pending;
  try {
    out = respond(app.state, app.pending, heard, { now: new Date(), lang: app.lang, lock: app.langMode !== 'auto' || !follow });
  } catch (err) {
    console.error(err);
    out = { state: app.state, pending: null, say: t().error, lang: app.lang };
  }
  // The built-in parser could not read it: ask the AI (only when the server has a key).
  if (out.notUnderstood && wasIdle && app.ai) {
    const viaAi = await askAi(heard, out.lang || app.lang);
    if (viaAi) out = viaAi;
  }
  if (out.action === 'bank_check') {
    applyOutcome(out, { follow });
    await runBankCheck('');
    return;
  }
  const reply = applyOutcome(out, { follow });
  await sayAloud(reply, out.lang || app.lang);
  // Keep the conversation going hands-free: listen for the answer by itself.
  const p = app.pending;
  if (voice && p && !p.idle && !p.card && canListen() && navigator.onLine) listenAfterPause();
}

// ---------- payment truth: money arriving, bank checks, unpaid UPI ----------

const nameFor = (id, lang = app.lang) => (id ? personName(L.findCustomer(app.state, id), lang) : '');

// Money reported by a soundbox line, a payment alert (Android app) or a bank SMS.
async function announceArrival(arrival) {
  const lang = app.lang;
  const R = replies(lang);
  let out;
  try {
    out = addArrival(app.state, arrival, { now: new Date() });
  } catch (err) {
    console.error(err);
    return;
  }
  app.state = out.state;
  persist();
  app.reply = out.matched ? R.paymentArrived(nameFor(out.matched.customerId, lang), money(out.matched.amount)) : R.paymentNoSale(money(arrival.amount), arrival.payer);
  render();
  await sayAloud(app.reply, lang);
}

// Read the day's bank SMS (may be none), then ask about each UPI sale that never arrived.
async function runBankCheck(smsText = '') {
  const res = bankCheck(app.state, smsText, { now: new Date() });
  app.state = res.state;
  persist();
  app.unpaid = res.missing;
  await askNextUnpaid(true);
}

async function askNextUnpaid(first = false) {
  const lang = app.lang;
  const R = replies(lang);
  const next = (app.unpaid || []).shift();
  app.udhaarOffer = null;
  if (!next) {
    if (first) { app.reply = R.bankAllClear; render(); await sayAloud(app.reply, lang); }
    return;
  }
  app.reply = R.notReceived(nameFor(next.customerId, lang), money(next.amount));
  if (next.customerId) app.udhaarOffer = next;
  render();
  await sayAloud(app.reply, lang);
  // Voice-first: wait for "haan" or "nahi" without a tap.
  if (app.udhaarOffer && canListen() && navigator.onLine) listenAfterPause();
  else if (!next.customerId) await askNextUnpaid();
}

async function putOnUdhaar(entryId, heard = '') {
  const lang = app.lang;
  const R = replies(lang);
  const e = L.findEntry(app.state, entryId);
  try {
    app.state = moveToUdhaar(app.state, entryId, { now: new Date(), heard }).state;
  } catch (err) {
    console.error(err);
    return;
  }
  persist();
  const bal = L.balanceOf(app.state, e.customerId);
  app.reply = `${R.movedToUdhaar} ${R.balance(nameFor(e.customerId, lang), bal / 100)}`; // rupees as a number, like dialog.js
  app.udhaarOffer = null;
  render();
  await sayAloud(app.reply, lang);
}

// "haan" / "nahi" to "…nahi aaye, udhaar mein daal doon?". Anything else is a new sentence.
async function answerUdhaarOffer(heard) {
  const offer = app.udhaarOffer;
  const yn = parseYesNo(heard);
  if (yn.answer === 'yes') { await putOnUdhaar(offer.entryId, heard); await askNextUnpaid(); return true; }
  if (yn.answer === 'no') {
    app.udhaarOffer = null;
    app.reply = replies(app.lang).leftAsIs;
    render();
    await sayAloud(app.reply, app.lang);
    await askNextUnpaid();
    return true;
  }
  app.udhaarOffer = null;
  return false;
}

function demoPanelHtml() {
  const u = t();
  return `<details class="demo-panel" open><summary>${esc(u.demoTitle)}</summary>
    <div class="demo-row"><input id="demoAmount" type="number" inputmode="numeric" value="38" aria-label="₹">
      <button type="button" data-action="demo-soundbox">${esc(u.demoSoundbox)}</button></div>
    <textarea id="demoSms" rows="2" placeholder="${esc(u.demoSms)}"></textarea>
    <div class="demo-row"><button type="button" data-action="demo-bank">${esc(u.demoBank)}</button>
      <button type="button" data-action="reset">${esc(u.reset)}</button></div>
  </details>`;
}

// The soundbox line is spoken by the phone itself, then read back through the same
// parser a live soundbox would go through.
async function demoSoundbox() {
  const amt = Number($('demoAmount')?.value);
  if (!(amt > 0)) return;
  const line = `PhonePe par ${amt} rupaye prapt hue`;
  await sayAloud(line, 'hi');
  const heard = parseSoundbox(line);
  if (heard) await announceArrival({ amount: heard.amount, source: 'soundbox', app: heard.app });
}

// For the Android app (Trupti's native.js): payment alerts and SMS come in as raw text.
//   window.BolKhata.onPaymentText(JSON.stringify({ source: 'notification' | 'sms', pkg, title, text, at }))
window.BolKhata = {
  onPaymentText(raw) {
    let msg;
    try { msg = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return false; }
    if (!msg) return false;
    if (msg.source === 'sms') {
      const m = parseBankSms(msg.text || msg.body);
      if (m) announceArrival({ amount: m.amount, source: 'sms', payer: m.payer, ref: m.ref });
      return Boolean(m);
    }
    const a = parsePaymentAlert({ app: msg.pkg || msg.packageName || '', title: msg.title || '', text: msg.text || '' });
    if (a) announceArrival({ amount: a.amount, source: 'alert', payer: a.payer, ref: a.ref, app: a.app });
    return Boolean(a);
  },
  bankCheck: (smsText) => runBankCheck(smsText),
};

// ---------- AI fallback (server.js + llm.js, only with LLM_API_KEY) ----------

app.ai = false;
fetch('/api/health').then((r) => (r.ok ? r.json() : null)).then((h) => { app.ai = Boolean(h?.llm); }).catch(() => {});

async function askAi(heard, lang) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500); // Gemini 2 s + Groq 2 s + network
  try {
    const res = await fetch('/api/parse', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ text: heard, context: aiContext(app.state) }),
    });
    const body = await res.json();
    const p = body?.ok ? fromAi(body.result, app.state, lang) : null;
    if (!p) return null;
    const out = respondParsed(app.state, heard, p, { now: new Date(), lang });
    return out.notUnderstood ? null : out;
  } catch {
    return null; // offline, slow or failed: keep "didn't understand"
  } finally {
    clearTimeout(timer);
  }
}

// After the app speaks, wait a moment before listening, so the mic does not catch the
// end of the app's own voice (or the room's echo of it) as an answer.
const ECHO_PAUSE_MS = 400;
function listenAfterPause() {
  setTimeout(() => { if (app.status === 'idle' && !app.listening) startListening(); }, ECHO_PAUSE_MS);
}

function startListening() {
  const u = t();
  if (!hasRecognition()) { app.notice = u.noMic; renderDock(); return; }
  if (!window.isSecureContext) { app.notice = u.insecure; renderDock(); return; }
  if (!navigator.onLine) { app.notice = u.network; renderDock(); return; }
  stopSpeaking();
  app.notice = '';
  app.heard = '';
  app.status = 'listening';
  renderDock();
  let handled = false;
  try {
    app.listening = listen(app.lang, {
      onInterim: (partial) => { app.heard = partial; renderDock(); },
      onResult: (guesses) => {
        handled = true;
        app.listening = null;
        handleUtterance(pickBest(guesses), { voice: true });
      },
      onError: (code) => {
        app.listening = null;
        app.status = 'idle';
        if (code === 'not-allowed' || code === 'service-not-allowed') app.notice = u.micBlocked;
        else if (code === 'network') app.notice = u.network;
        else if (code === 'no-speech') app.notice = u.noSpeech;
        renderDock();
      },
      onEnd: () => {
        app.listening = null;
        if (!handled && app.status === 'listening') { app.status = 'idle'; renderDock(); }
      },
    });
  } catch (err) {
    console.error(err);
    app.status = 'idle';
    app.notice = u.error;
    renderDock();
  }
}

function stopListening() {
  if (app.listening) app.listening.abort();
  app.listening = null;
  if (app.status === 'listening') app.status = 'idle';
}

async function onSave() {
  if (!app.pending) return;
  applyDeliveryDetails();
  const nameBox = $('cardNewName');
  if (nameBox) applyTypedName(nameBox.value);
  const lang = app.pending.req.lang || app.lang;
  let out;
  try {
    out = commit(app.state, app.pending, new Date());
  } catch {
    app.pending = refresh(app.state, app.pending);
    renderSheet();
    return;
  }
  stopListening();
  const reply = applyOutcome(out);
  await sayAloud(reply, lang);
}

function onCancel() {
  const R = replies(app.pending?.req?.lang || app.lang);
  stopListening();
  stopSpeaking();
  app.pending = null;
  app.reply = R.cancelled;
  app.status = 'idle';
  render();
}

// "+ New customer" on the Customers tab. A name typed in Devanagari is kept as typed for
// Hindi and Marathi, with Latin letters made from it for English. A phone number lets the
// WhatsApp reminder open the customer's own chat. A name already in the khata just opens it.
function addCustomerFromForm(form) {
  const raw = form.elements.name.value.trim().replace(/\s+/g, ' ');
  if (!raw) return;
  const local = hasDevanagari(raw) ? raw : '';
  const name = tidyName(local ? transliterate(raw) : raw);
  const same = app.state.customers.find((c) => c.name.toLowerCase() === name.toLowerCase() || (local && c.nameLocal === local));
  if (same) {
    app.openCustomer = same.id;
    render();
    return;
  }
  const areaRaw = form.elements.area.value.trim().replace(/\s+/g, ' ');
  const areaLocal = hasDevanagari(areaRaw) ? areaRaw : '';
  const area = areaLocal ? tidyName(transliterate(areaRaw)) : areaRaw;
  const phone = form.elements.phone.value.replace(/\D/g, '').slice(-10);
  const { state, id } = L.addCustomer(app.state, { name, nameLocal: local, area, areaLocal, phone });
  app.state = state;
  app.openCustomer = id;
  persist();
  render();
}

// ✎ on the Stock tab: a new price and/or a shelf count, saved when Save is tapped.
// The count is saved as an adjustment entry (never an edit), like a spoken count.
async function editItemFromForm(form) {
  const item = L.findItem(app.state, form.dataset.item);
  if (!item) return;
  const price = Math.round(parseFloat(form.elements.price.value) * 100);
  const counted = Math.round(parseFloat(form.elements.count.value) * L.Q);
  const R = replies(app.lang);
  const said = [];
  let state = app.state;
  if (price > 0 && price !== item.price) {
    state = L.setItemPrice(state, item.id, price).state;
    said.push(R.priceSaved(itemName(item, app.lang), money(price), UNIT_LABEL[item.unit][app.lang]));
  }
  if (counted >= 0) {
    const draft = L.quoteStockCount(state, { itemId: item.id, counted });
    if (draft.q !== 0) {
      state = L.record(state, draft, { now: new Date(), heard: '' }).state;
      said.push(t().countSaved);
    }
  }
  app.editItem = null;
  if (!said.length) {
    renderView();
    return;
  }
  app.state = state;
  app.heard = '';
  app.reply = said.join(' ');
  if (!persist()) app.reply = notSavedText();
  render();
  await sayAloud(app.reply, app.lang);
}

// "+ Stock arrived" on the Stock tab: opens the same read-back card as saying
// "bees kilo cheeni aayi", so nothing is saved until Save.
async function stockInFromForm(form) {
  // Not form.elements.item: that is a built-in function of every form, not the dropdown.
  const itemId = form.elements.stockItem.value;
  const q = parseFloat(form.elements.q.value);
  const cost = parseFloat(form.elements.cost.value);
  if (!itemId || !(q > 0)) return;
  app.prefill = null;
  const req = {
    intent: 'stock_in', customer: null, lines: [{ itemId, spoken: '', q: Math.round(q * L.Q), amount: null }],
    paidMode: null, paid: null, amount: null, cost: cost >= 0 ? Math.round(cost * 100) : null, heard: '', lang: app.lang,
    supplier: form.elements.supplier.value.trim().replace(/\s+/g, ' ') || null, expiry: form.elements.expiry.value || null,
  };
  const reply = applyOutcome(startEntry(app.state, req, new Date()), { follow: false });
  await sayAloud(reply, app.lang);
}

// "+ New item". A common item ("wheat", "gehu", "गहू") gets all its names in the three
// languages, so it is understood however it is said later. An item that is already in the
// list is not added twice. Afterwards "+ stock arrived" opens with the item chosen, and
// with the quantity that was said, if the item came up while saying a stock entry.
function addItem(form) {
  const name = form.elements.name.value.trim().replace(/\s+/g, ' ');
  const price = parseFloat(form.elements.price.value);
  if (!name || !(price > 0)) return;
  const latin = transliterate(name).toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
  const known = findCommonItem(name);
  const sameAs = (it) => (known && it.key === known.key) || [it.names?.hi, it.names?.mr, it.names?.en, it.names?.roman, ...(it.aliases || [])]
    .some((w) => w && (w === name || w.toLowerCase() === latin));
  let id = app.state.items.find(sameAs)?.id;
  if (!id) {
    const added = L.addItem(app.state, {
      key: known ? known.key : latin.replace(/\s+/g, '_') || `item_${Date.now()}`,
      names: known ? { ...known.names } : { hi: name, mr: name, en: name, roman: latin || name },
      aliases: [...new Set([...(known ? known.aliases : []), ...(latin ? [latin] : [])])],
      unit: form.elements.unit.value,
      price: Math.round(price * 100),
      reorderAt: 0,
    });
    app.state = added.state;
    id = added.id;
    persist();
  }
  app.prefill = { itemId: id, q: app.prefill?.q ?? null };
  render();
  $('stockIn')?.elements.q.focus();
}

// ---------- events ----------

document.addEventListener('click', (event) => {
  const el = event.target.closest('button, a');
  if (!el) return;
  const { tab, go, lang, customer, example, action, editItem } = el.dataset;
  if (tab || go) {
    app.view = tab || go;
    app.prefill = null;
    render();
    $('view').scrollTop = 0;
  } else if (lang) {
    stopListening();
    app.langMode = lang;
    remember('bolkhata.langMode', lang);
    if (lang !== 'auto') app.lang = lang;
    remember('bolkhata.lang', app.lang);
    setLangMenu(false);
    render();
  } else if (editItem) {
    app.editItem = app.editItem === editItem ? null : editItem;
    renderView();
  } else if (customer) {
    app.openCustomer = app.openCustomer === customer ? null : customer;
    renderView();
  } else if (example !== undefined) {
    handleUtterance(t().examples[Number(example)], { voice: false, follow: false });
  } else if (action === 'save') onSave();
  else if (action === 'cancel') onCancel();
  else if (action === 'reload') location.reload();
  else if (action === 'to-udhaar') putOnUdhaar(el.dataset.entry);
  else if (action === 'drive-connect') connectDrive();
  else if (action === 'drive-sync') syncNow({ interactive: true });
  else if (action === 'drive-off') disconnectDrive();
  else if (action === 'demo-soundbox') demoSoundbox();
  else if (action === 'demo-bank') runBankCheck($('demoSms')?.value || '');
  else if (action === 'paid-all') editCard((req) => { req.paidMode = 'all'; });
  else if (action === 'paid-none') editCard((req) => { Object.assign(req, { paidMode: 'none', paid: 0 }); });
  else if (action === 'empty') {
    if (window.confirm(t().emptyConfirm)) {
      if (app.drive.linked) disconnectDrive(); // a fresh khata must not merge with the old one on Drive
      app.state = L.emptyState();
      persist();
      Object.assign(app, { pending: null, reply: '', heard: '', notice: '', view: 'home' });
      render();
    }
  }
  else if (action === 'reset') {
    if (window.confirm(t().resetConfirm)) {
      if (app.drive.linked) disconnectDrive(); // a fresh khata must not merge with the old one on Drive
      app.state = buildSampleState(new Date());
      persist();
      Object.assign(app, { pending: null, reply: '', heard: '', notice: '' });
      render();
    }
  }
});

$('mic').addEventListener('click', () => {
  if (app.listening) {
    app.listening.stop();
    return;
  }
  startListening();
});

function setLangMenu(open) {
  $('langMenu').hidden = !open;
  $('langBtn').setAttribute('aria-expanded', String(open));
  if (open) $('langMenu').querySelector('[aria-checked="true"]')?.focus();
}
$('langBtn').addEventListener('click', () => setLangMenu($('langMenu').hidden));
document.addEventListener('click', (event) => {
  if (!$('langMenu').hidden && !event.target.closest('.lang-pick')) setLangMenu(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('langMenu').hidden) { setLangMenu(false); $('langBtn').focus(); }
});

$('mute').addEventListener('click', () => {
  app.muted = !app.muted;
  remember('bolkhata.muted', app.muted ? '1' : '0');
  if (app.muted) stopSpeaking();
  renderHeader();
});

$('typeForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('typeInput');
  const text = input.value;
  input.value = '';
  stopListening();
  handleUtterance(text, { voice: false });
});

$('sheet').addEventListener('change', onCardChange);
// The new-name box updates the card on every letter, so Save is ready the moment a name is typed.
$('sheet').addEventListener('input', (event) => {
  if (event.target.dataset.field === 'newName' && app.pending) applyTypedName(event.target.value);
});

document.addEventListener('submit', (event) => {
  const forms = { addItem, addCustomer: addCustomerFromForm, stockIn: stockInFromForm, editItem: editItemFromForm };
  const handle = forms[event.target.id];
  if (handle) {
    event.preventDefault();
    handle(event.target);
  }
});

window.addEventListener('online', renderHeader);
window.addEventListener('offline', renderHeader);
document.addEventListener('visibilitychange', () => { if (document.hidden) stopListening(); });

render();

// Install button. Android Chrome says when the app can be installed; we keep that
// offer and show our own 📲 button, because shopkeepers rarely open Chrome's menu.
// iPhone never offers this: there it is Share -> Add to Home Screen.
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installOffer = event;
  renderHeader();
});
window.addEventListener('appinstalled', () => {
  installOffer = null;
  renderHeader();
});
$('install').addEventListener('click', async () => {
  if (!installOffer) return;
  const offer = installOffer;
  installOffer = null;
  await offer.prompt();
  renderHeader();
});

// Keep a copy of the app on the phone so it opens without internet (see sw.js).
// Service workers need https or localhost, so on a Wi-Fi address this is skipped.
// A shop keeps BolKhata open all day, so a fix on the live link would never load. When the
// app comes back to the screen, check the live version; if it is newer, show a bar to load
// it. Never reload by itself: that could drop an entry the shopkeeper is confirming.
async function checkForUpdate() {
  if (!VERSION.commit || app.updateReady || !navigator.onLine) return; // local copies have no version
  try {
    const text = await (await fetch('./version.js', { cache: 'no-store' })).text();
    const live = (text.match(/commit: '([0-9a-f]+)'/) || [])[1];
    if (live && live !== VERSION.commit) {
      app.updateReady = true;
      renderView();
    }
  } catch { /* offline or slow: check again next time */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdate(); });
setTimeout(checkForUpdate, 15000);

// Ask Chrome not to clear the khata when the phone runs low on space. Chrome decides
// quietly (no popup); if it says no, the data is kept as before.
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Offline copy not set up:', err));
}

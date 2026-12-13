// BolKhata in the browser: screens, voice, and the link to the conversation engine.
// All shop data stays on this device (localStorage) and is never sent to a server.
// The only thing that leaves the phone is the voice, which Chrome sends to its speech service.

import * as L from './lib/ledger.js';
import { buildSampleState, SAMPLE_CUSTOMERS } from './lib/seed.js';
import { respond, respondParsed, commit, refresh, startEntry, summarise } from './lib/dialog.js';
import { aiContext, fromAi } from './lib/ai.js';
import { parseUtterance, parseYesNo } from './lib/parser.js';
import { reconcile } from './lib/reconcile.js';
import { addArrival, bankCheck, moveToUdhaar, acceptOffer, acceptCombo } from './lib/payments.js';
import { parseSoundbox } from './lib/soundbox.js';
import { parsePaymentAlert } from './lib/alerts.js';
import { parseBankSms } from './lib/sms.js';
import { mergeKhata, remoteIsBehind, newIdTag } from './lib/sync.js';
import { driveAvailable, getToken, readKhata, writeKhata, signOut, needsPerson, hasNativeSignIn } from './drive.js';
import { transliterate, hasDevanagari, tidyName } from './lib/text.js';
import { money, rupee, qty, itemName, personName, placeName, timeOf, dayOf, UNIT_LABEL, dateOf, daysUntil } from './lib/format.js';
import { replies } from './lib/replies.js';
import { UI } from './lib/ui-text.js';
import { canListen, hasRecognition, canSpeak, listen, speak, stopSpeaking, voicesFor, voiceChoice, voiceRate, setVoiceChoice, setVoiceRate, setSpeakUrl, aiVoiceAvailable, AI_VOICE, privateListening, setPrivateListening, speechStatus, installSpeech, listenLive } from './voice.js';
import { createEar } from './lib/listen-filter.js';
import { MODES, LANGS, followSpeech } from './lib/lang.js';
import { readSaved } from './lib/storage.js';
import { findCommonItem } from './lib/catalog.js';
import { VERSION } from './version.js';
import { buildDigest, series, PERIOD_COMPARE } from './lib/digest.js';
import { runNightly, untold, markTold, emptyNightly, clearAlert, isCleared } from './lib/nightly.js';
import { DIGEST_TEXT, DASH_TEXT, alertText, alertFigure, nightNote, weekdayOf } from './lib/digest-text.js';
import { countUp, freshness, swap, reduced } from './lib/motion.js';
import { startTour, stopTour } from './tour.js';
import { parseImportRows, applyImport, buildTemplateCsv, CSV_READ, isCsvFile, stripBom } from './lib/import.js';
import { ONBOARD_KEY, ONBOARD_STEP_KEY, SETUP_LAST, VOICE_STOCK_EXAMPLE, isUntouchedSample, shouldOnboard, hasSkipFlag, readSetupProgress, addCustomerWithOpening, firstSaleExample } from './lib/onboarding.js';
import { APK_URL, androidBrowser, newerApk, siteApkBuild, SITE, startedOk, newerVersion, applyUpdate, isNative, notesOn, setNotes, canNotify, canRemind, notify, remindTonight, NOTE } from './lib/updates.js';

const STORE = 'bolkhata.v1';
const fresh = freshness(); // which entries are new since the last draw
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
function forget(key) {
  try { localStorage.removeItem(key); } catch { /* nothing kept, nothing to clear */ }
}
// Set while the khata is the demo sample shop (demo chosen, or setup skipped on it): Home then
// shows a bar to start the shopkeeper's own shop, and the end of the demo tour points to it.
const DEMO_SHOP = 'bolkhata.demoShop';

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
  // How the app answers: 'voice' says each reply; 'inbox' keeps replies in the inbox and reads
  // them together on one tap; 'silent' only keeps them (no voice at all).
  replyMode: recall('bolkhata.replyMode') || 'voice',
  inbox: (() => { try { return JSON.parse(localStorage.getItem('bolkhata.inbox') || '[]'); } catch { return []; } })(),
  // The app's own reader goes first; the AI only gets sentences it could not read.
  aiFirst: false,
  openEntry: null, // the ledger line tapped open
  copied: false,
  view: 'home',
  status: 'idle',
  heard: '',
  reply: '',
  notice: '',
  unsaved: false, // true while the latest khata is only in memory
  listening: null,
  openCustomer: null,
  importPreview: null,
  importDone: '',
  openAddItem: false,
  onboard: null,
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

// Screens by name. The ui-text keys stay as first written: step3* is the items screen, step4* old
// udhaar, step5* replies, step6* the first sale; the Drive screen uses drive* keys.
const OB = { START: 0, LANG: 1, SHOP: 2, DRIVE: 3, ITEMS: 4, UDHAAR: 5, REPLIES: 6, SALE: SETUP_LAST };

function newOnboardState() {
  return { step: 0, paused: false, voiceTry: false, udhaarRows: [{ name: '', amount: '' }], firstCustomerId: null };
}

// Show first-open setup only on a fresh, untouched sample shop. Existing shops with real
// entries are marked onboarded silently so they never see the setup screens.
const savedOnboarded = recall(ONBOARD_KEY);
// Setup that was under way when the app closed (first open or "Set up again") carries on from
// the same screen; it is checked first, because "own shop" has already emptied the sample khata.
const midSetup = readSetupProgress(recall(ONBOARD_STEP_KEY));
if (midSetup && !app.locked) {
  if (!hasSkipFlag(location.search)) {
    app.onboard = { ...newOnboardState(), ...midSetup };
    app.view = 'onboard';
  }
} else if (!savedOnboarded && !app.locked) {
  if (!isUntouchedSample(app.state)) remember(ONBOARD_KEY, '1');
  else if (shouldOnboard(app.state, savedOnboarded, location.search)) {
    app.onboard = newOnboardState();
    app.view = 'onboard';
  }
}

// Save the khata and keep the warning on screen for as long as saving fails.
function persist({ fromDrive = false } = {}) {
  if (!fromDrive) app.state = { ...app.state, savedAt: new Date().toISOString() };
  app.unsaved = app.locked || !saveState(app.state);
  if (!fromDrive) scheduleSync();
  eveningNote();
  return !app.unsaved;
}

// The 9 pm reminder (Android app): today's sales against yesterday (the week on Sundays, the
// month on its last day), UPI not seen yet, new udhaar, and the loudest alerts. Worked out again
// after every change, so at 9 pm it carries the day's latest numbers without the app running.
let eveningTimer = null;
function eveningNote() {
  clearTimeout(eveningTimer);
  eveningTimer = setTimeout(() => {
    const u = t();
    const now = new Date();
    const digest = buildDigest(app.state, { day: now, now });
    const tot = reconcile(app.state).totals;
    const stuck = tot.waitingAmount + tot.missingAmount;
    const note = nightNote(digest, app.state, app.lang, now);
    const body = [u.noteEveningBody(rupee(digest.stats.sales), stuck ? rupee(stuck) : '', digest.stats.newUdhaar ? rupee(digest.stats.newUdhaar) : ''), note.body].filter(Boolean).join('\n');
    remindTonight(note.title, body).catch(() => {});
    nightlyCatchUp();
    tellAlerts(digest.alerts);
  }, 2000);
}

// ---------- the nightly report (lib/nightly.js) ----------
// Catch-up: each time the app runs, every finished day since the last report gets one.
const NIGHTLY_KEY = 'bolkhata.nightly';
app.nightly = (() => { try { return { ...emptyNightly(), ...JSON.parse(recall(NIGHTLY_KEY) || 'null') }; } catch { return emptyNightly(); } })();
const keepNightly = () => remember(NIGHTLY_KEY, JSON.stringify(app.nightly));

function nightlyCatchUp() {
  if (app.locked) return;
  const { saved, ran } = runNightly(app.state, app.nightly, { now: new Date() });
  if (saved.last === app.nightly.last && !ran.length) return;
  app.nightly = saved;
  keepNightly();
  // Only the newest night is announced: the first run after an update may cover a month.
  if (ran.length) tellAlerts(ran[ran.length - 1].alerts);
}

// A "high" alert (money is probably wrong right now) is told once: a phone notification when the
// app is in the background (a UPI alert heard while the shopkeeper serves), a bar when on screen.
function tellAlerts(alerts) {
  const fresh = untold(app.nightly, alerts);
  if (!fresh.length) return;
  app.nightly = markTold(app.nightly, fresh.map((a) => a.id));
  keepNightly();
  const lines = fresh.map((a) => alertText(a, app.state, app.lang));
  if (document.hidden) notify(NOTE.alert, (DIGEST_TEXT[app.lang] || DIGEST_TEXT.en).alertTitle, lines.join('\n')).catch(() => {});
  app.alertBar = lines[0] + (lines.length > 1 ? ` (+${lines.length - 1})` : '');
  renderView();
  $('view').querySelector('.alert-bar')?.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' }); // a red alert beats the newest line
}
setInterval(() => { if (!document.hidden) nightlyCatchUp(); }, 10 * 60_000); // the app left open past midnight
setTimeout(nightlyCatchUp, 1500); // on opening: the nights missed since the last run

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

// quiet: a background try after "connect again" appeared; it shows nothing unless it works.
async function syncNow({ interactive = false, quiet = false } = {}) {
  if (!app.drive.linked || syncing) return syncing;
  const before = app.drive.status;
  syncing = (async () => {
    if (!quiet) {
      app.drive.status = 'syncing';
      renderDriveRow();
    }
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
      // Only a real "Google needs you" asks for a tap; a hiccup stays 'error' and the next sync retries.
      app.drive.status = quiet ? before : needsPerson(err) ? 'signin' : 'error';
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
      // Nothing written on this phone yet (a new phone, or setup): take the Drive khata without asking.
      if (app.state.entries.length && !window.confirm(t().driveAdopt)) return;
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

// The Drive screen in setup: connect, then carry on. A khata that came back from Drive (a new
// phone) already has its items and customers, so setup goes on to the replies screen.
async function connectDriveInSetup() {
  if (!app.onboard) return;
  app.onboard.driveStatus = 'working';
  render();
  await connectDrive();
  if (!app.onboard) return;
  // Tapped "later" while Google's window was still open: the sign-in may still finish, but
  // setup has moved on, so only redraw (Settings shows the Drive state) and don't jump back.
  if (app.onboard.step !== OB.DRIVE) {
    app.onboard.driveStatus = app.drive.linked ? 'linked' : '';
    render();
    return;
  }
  const o = t().ob;
  if (!app.drive.linked) {
    app.onboard.driveStatus = 'failed';
    render();
    sayAloud(o.driveFailed, app.lang);
    return;
  }
  const s = app.state;
  if (s.entries.length || s.customers.length || s.items.length) {
    app.onboard.restored = o.driveRestored(s.customers.length, s.items.length);
    app.onboard.firstCustomerId = s.customers[0]?.id || null;
    setOnboardStep(OB.REPLIES); // shows and says the restored line first
  } else {
    app.onboard.driveStatus = 'linked';
    render();
    sayAloud(o.driveLinked, app.lang);
  }
}

function disconnectDrive() {
  app.drive = { linked: false, status: 'idle', last: null, fileId: null };
  remember(DRIVE_KEY, '0');
  signOut();
  renderDriveRow();
}

// The Google Drive card in Settings. Plain words: connected, last saved, connect again.
function driveSettingsHtml() {
  const u = t();
  const d = app.drive;
  const hint = `<p class="set-hint">${esc(u.sDriveHint)}</p>`;
  if (!driveAvailable()) return `<div class="set-card"><p class="drive-state off"><i></i>${esc(u.backupOffSafe)}</p>${hint}</div>`;
  if (!d.linked) {
    return `<div class="set-card"><p class="drive-state off"><i></i>${esc(u.sDriveNot)}</p>${hint}
      <div class="set-actions"><button type="button" class="set-btn primary" data-action="drive-connect">${esc(u.driveConnect)}</button></div></div>`;
  }
  const warn = d.status === 'error' || d.status === 'signin';
  const label = d.status === 'syncing' ? u.driveSyncing : d.status === 'error' ? u.driveError : d.status === 'signin' ? u.driveAgain
    : `${u.driveOn}${d.last ? `, ${u.driveLast(timeOf(d.last.toISOString(), app.lang))}` : ''}`;
  const main = warn
    ? `<button type="button" class="set-btn primary" data-action="drive-sync">${esc(u.driveAgain)}</button>`
    : `<button type="button" class="set-btn" data-action="drive-sync">${esc(u.sSaveNow)}</button>`;
  return `<div class="set-card"><p class="drive-state ${warn ? 'warn' : d.status === 'syncing' ? 'busy' : 'on'}"><i></i>${esc(label)}</p>${hint}
    <div class="set-actions">${main}<button type="button" class="set-link" data-action="drive-off">${esc(u.driveOff)}</button></div></div>`;
}

function renderDriveRow() {
  const row = document.querySelector('.drive-slot');
  if (row) row.innerHTML = driveSettingsHtml();
  renderHeader();
}

// In the app Google's sign-in is silent once the shopkeeper has said yes, so a "connect again"
// that came from a hiccup can heal itself: try quietly, at most once a minute.
let lastQuiet = 0;
function healQuietly() {
  if (!app.drive.linked || app.drive.status !== 'signin' || !hasNativeSignIn() || Date.now() - lastQuiet < 60_000) return;
  lastQuiet = Date.now();
  syncNow({ quiet: true });
}
setInterval(() => {
  if (!app.drive.linked || document.hidden) return;
  if (app.drive.status === 'signin') healQuietly();
  else syncNow();
}, 15_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { scheduleSync(300); healQuietly(); nightlyCatchUp(); } });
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
  document.body.dataset.view = app.view;
  document.body.classList.toggle('ob-with-dock', Boolean(app.view === 'onboard' && app.onboard && (app.onboard.step === OB.SALE || app.onboard.voiceTry)));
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
  bell: svg('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>'),
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
};

function renderHeader() {
  const u = t();
  document.querySelector('.brand h1').textContent = u.title;
  $('tagline').textContent = u.tagline;
  $('offline').hidden = navigator.onLine;
  $('offline').textContent = u.offline;
  const mute = $('mute');
  if (app.replyMode === 'voice') {
    mute.dataset.action = 'toggle-sound';
    mute.innerHTML = app.muted ? ICON.muted : ICON.sound;
    mute.setAttribute('aria-pressed', String(app.muted));
    mute.title = app.muted ? u.unmute : u.mute;
  } else {
    const unread = app.inbox.filter((x) => !x.read).length;
    mute.dataset.action = 'open-inbox';
    mute.removeAttribute('aria-pressed');
    mute.innerHTML = `${ICON.bell}${unread ? `<span class="dot-count">${unread}</span>` : ''}`;
    mute.title = u.inbox;
  }
  mute.setAttribute('aria-label', mute.title);
  const gear = $('settingsBtn');
  gear.setAttribute('aria-label', u.settings);
  gear.title = u.settings;
  if (app.view === 'settings') gear.setAttribute('aria-current', 'page'); else gear.removeAttribute('aria-current');
  // A small dot on the gear while the khata is not backed up to Drive.
  const backupOff = driveAvailable() && (!app.drive.linked || app.drive.status === 'error' || app.drive.status === 'signin');
  $('settingsDot').hidden = !backupOff;
  if (backupOff) gear.title = `${u.settings}: ${u.backupOff}`;
  const install = $('install');
  // An Android phone's browser gets the APK, but only once this site has one to give.
  install.hidden = androidBrowser() ? !app.apkBuild : (!installOffer || standalone());
  install.title = u.install;
  install.setAttribute('aria-label', u.install);
  const big = $('bigScreen');
  big.textContent = u.bigScreen;
  $('typeInput').placeholder = u.typePlaceholder;
  $('typeSend').textContent = u.send;
}

function lineSummary(lines) {
  return lines.map((l) => {
    const item = L.findItem(app.state, l.itemId);
    return `${itemName(item, app.lang)} ${qty(l.q, item.unit, app.lang)}`;
  }).join(', ');
}

// One ledger line: time in the red margin, who and what in the middle, the money on the right.
const EDITABLE = new Set(['sale', 'payment', 'opening_balance', 'stock_in', 'return']);
function lineHtml(e, reversed, { kind, who, what = '', amount = '', tone = '', badges = '', action = '', heard = '', unseenUpi = false }) {
  const u = t();
  const today = L.isSameDay(e.at, new Date());
  const when = today ? timeOf(e.at, app.lang) : `${dayOf(e.at, app.lang)}, ${timeOf(e.at, app.lang)}`;
  const f = fresh.attrs(e.id);
  const canOpen = !reversed && (EDITABLE.has(e.type) || heard);
  const open = canOpen && app.openEntry === e.id;
  // Tapped open: what was said, and the two ways to fix it.
  const more = open ? `<div class="entry-more">${EDITABLE.has(e.type) ? `<div class="entry-actions">${unseenUpi ? `
      <button type="button" class="got" data-action="upi-got" data-entry="${e.id}">${esc(u.upiGot)}</button>` : ''}
      <button type="button" data-action="edit-entry" data-entry="${e.id}">${esc(u.changeEntry)}</button>
      <button type="button" class="danger" data-action="remove-entry" data-entry="${e.id}">${esc(u.removeEntry)}</button></div>` : ''}</div>` : '';
  return `<article class="entry kind-${kind} tone-${tone || 'plain'}${reversed ? ' reversed' : ''}${open ? ' open' : ''}${f.cls}"${f.style}${canOpen ? ` data-open-entry="${e.id}" tabindex="0" aria-expanded="${open}"` : ''}>
    <div class="row"><span class="who">${esc(who)}</span>${amount ? `<span class="amt ${tone}">${amount}</span>` : ''}</div>
    <div class="row sub"><span class="what">${esc(what)}</span><span class="meta">${badges}<time>${esc(when)}</time></span></div>${action}
    ${heard ? `<div class="heard">“${esc(heard)}”</div>` : ''}${more}
  </article>`;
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
  let amount = '';
  let tone = '';
  let label = what;
  if (e.type === 'sale') {
    amount = rupee(e.total);
    tone = e.udhaar && !e.paid ? 'naam' : '';
    if (e.paid && e.udhaar) badges += `<span class="badge green">${u.paid} ${rupee(e.paid)}</span>`;
    if (e.udhaar) badges += `<span class="badge red">${u.udhaar} ${rupee(e.udhaar)}</span>`;
    if (e.discount) badges += `<span class="badge">${u.discount} ${rupee(e.discount)}</span>`;
    if (e.paid && (!e.via || e.via === 'card')) badges += `<span class="badge">${esc(e.via === 'card' ? u.payCard : u.payCash)}</span>`;
    if (e.upiPaid != null && e.upiPaid < e.paid) badges += `<span class="badge">UPI ${rupee(e.upiPaid)} + ${u.cashShort} ${rupee(e.paid - e.upiPaid)}</span>`;
  } else if (e.type === 'return') {
    amount = `−${rupee(e.amount)}`;
    tone = e.refund === 'udhaar' ? 'jama' : '';
    badges += `<span class="badge">${esc(e.refund === 'udhaar' ? u.refundUdhaar : u.refundCash)}</span>`;
    label = `${u.returned}${what ? `: ${what}` : ''}`;
  } else if (e.type === 'limit') {
    amount = rupee(e.amount);
    label = u.limitSet;
  } else if (e.type === 'shortage') {
    label = `${u.notGiven}: ${(e.itemIds || []).map((id) => itemName(L.findItem(s, id), app.lang)).join(', ')}`;
    badges += `<span class="badge">${esc(u.toOrder)}</span>`;
  } else if (e.type === 'payment') {
    amount = `+${rupee(e.amount)}`;
    tone = 'jama';
    label = u.payment;
    if (e.via !== 'upi') badges += `<span class="badge">${esc(e.via === 'card' ? u.payCard : u.payCash)}</span>`;
  } else if (e.type === 'opening_balance') {
    amount = rupee(e.amount);
    tone = 'naam';
    label = u.udhaar;
  } else if (e.type === 'stock_in' && (e.cost || e.supplier || e.expiry)) {
    if (e.cost) amount = rupee(e.cost);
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
  if (truth && (e.type === 'sale' || e.type === 'payment') && !e.udhaar) tone = truth.status === 'waiting' ? 'wait' : truth.status === 'missing' ? 'naam' : tone;
  if (truth) {
    const label = { confirmed: u.stConfirmed, double: u.stDouble, waiting: u.stWaiting, missing: u.stMissing }[truth.status];
    badges += `<span class="badge status-${truth.status}">${esc(label)}</span>`;
    // Two UPI sales of the same amount and one payment: the oldest got it, but say so.
    if (truth.shared > 1 && truth.status !== 'waiting') badges += `<span class="badge status-waiting">${esc(u.sameAmount(truth.shared))}</span>`;
    if (truth.status === 'missing' && e.customerId) action = `<button type="button" class="chase" data-action="to-udhaar" data-entry="${e.id}">${esc(u.toUdhaar)}</button>`;
  }
  const unseenUpi = Boolean(truth && (truth.status === 'waiting' || truth.status === 'missing'));
  // Nobody said how it was paid: one tap says it (UPI that arrives in 5 minutes settles it by itself).
  const howPaid = Boolean(truth && truth.status === 'undecided');
  if (howPaid) {
    tone = 'wait';
    action = `<div class="how-paid"><span>${esc(u.howPaid)}</span>${['cash', 'upi', 'udhaar'].map((m) => `<button type="button" data-action="how-paid" data-mode="${m}" data-entry="${e.id}">${esc({ cash: u.payCash, upi: 'UPI', udhaar: u.udhaar }[m])}</button>`).join('')}</div>`;
  }
  return lineHtml(e, reversed, { kind: e.type, who, what: label, amount, tone, badges, action, heard: e.heard, unseenUpi });
}

// Money that came in (soundbox, payment alert, bank SMS), and bank checks.
function arrivalHtml(e, reversed) {
  const u = t();
  if (e.type === 'bank_check') return lineHtml(e, reversed, { kind: 'bank_check', who: u.bankCheckRow });
  const loose = app.truth?.unmatched.some((x) => x.id === e.id);
  const via = [e.app, e.payer].filter(Boolean).join(', ');
  const badges = `<span class="badge">${esc(u.sources[e.source] || e.source)}</span>${loose ? `<span class="badge status-waiting">${esc(u.whose)}</span>` : ''}`;
  return lineHtml(e, reversed, { kind: `upi_in${loose ? ' loose' : ''}`, who: u.upiIn, what: via, amount: `+${rupee(e.amount)}`, tone: 'jama', badges });
}

const emptyHtml = () => `<p class="empty">${t().noEntries}</p>`;

// A UPI arrival that matched a sale is shown as ✔ on that sale; listing it again looks like ₹ twice.
const notMatchedArrival = ({ entry: e }) => e.type !== 'upi_in' || Boolean(app.truth?.unmatched.some((x) => x.id === e.id));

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
    : !app.spoke || app.showExamples ? `<div class="examples"><p>${esc(u.tryThese.replace(/[:：]\s*$/, ''))}</p><div class="chips">${u.examples.map((x, i) => `<button type="button" class="chip" data-example="${i}">${esc(x)}</button>`).join('')}</div></div>` : '';
  const recent = L.visibleEntries(s).filter(notMatchedArrival).slice(0, 5);
  const tot = app.truth?.totals || { verifiedAmount: 0, waitingAmount: 0, missingAmount: 0, missing: 0 };
  const stuck = tot.waitingAmount + tot.missingAmount;
  // The truth bar: what was sold, how much UPI really arrived, and how much hasn't.
  const upiAll = tot.verifiedAmount + stuck;
  const stuckTone = tot.missing ? 'miss' : stuck ? 'wait' : 'calm';
  const owedToday = !upiAll && day.newUdhaar ? `<div class="truth"><button type="button" class="truth-item miss" data-go="customers">${esc(u.newUdhaar)} <b data-count="newUdhaar" data-value="${day.newUdhaar}">${rupee(day.newUdhaar)}</b></button></div>` : '';
  const truth = upiAll ? `<div class="truth">
      <button type="button" class="truth-item ok" data-go="today"><span class="sym" aria-hidden="true">✔</span>${esc(u.upiOk)} <b data-count="upiOk" data-value="${tot.verifiedAmount}">${rupee(tot.verifiedAmount)}</b></button>
      <button type="button" class="truth-item ${stuckTone}" data-go="today"><span class="sym" aria-hidden="true">${tot.missing ? '✖' : '⏳'}</span>${esc(u.upiStuck)} <b data-count="upiStuck" data-value="${stuck}">${rupee(stuck)}</b></button>
    </div>` : '';
  // Needs a look: money with no "how", UPI nobody claimed, goods to order or recount, limits crossed.
  const bal = L.balances(s);
  const overLimit = s.customers.filter((c) => { const lim = L.limitOf(s, c.id); return lim != null && bal.get(c.id) > lim; }).length;
  const unclaimed = (app.truth?.unmatched || []).length;
  const toOrder = L.shortages(s).length;
  const recount = L.needsRecount(s).length;
  const attention = [
    tot.undecided ? [`${u.howPaid} ${tot.undecided}`, 'today', 'wait'] : null,
    unclaimed ? [`${u.whoseUpi} ${unclaimed}`, 'today', 'wait'] : null,
    overLimit ? [`${u.overLimitN} ${overLimit}`, 'customers', 'miss'] : null,
    toOrder ? [`${u.toOrder} ${toOrder}`, 'stock', 'calm'] : null,
    recount ? [`${u.recount} ${recount}`, 'stock', 'miss'] : null,
  ].filter(Boolean);
  const attentionHtml = attention.length ? `<div class="attention" role="list" aria-label="${esc(u.attention)}">${attention.map(([label, go, tone]) => `<button type="button" role="listitem" class="att ${tone}" data-go="${go}">${esc(label)}</button>`).join('')}</div>` : '';
  const demoBar = recall(DEMO_SHOP) === '1'
    ? `<div class="demo-bar"><p>${esc(u.ob.demoBar)}</p><button type="button" class="ob-big primary" data-action="ob-own">${esc(u.ob.ownShop)}</button></div>` : '';
  return `${DEMO ? demoPanelHtml() : ''}${demoBar}<section class="hisaab">
      <button type="button" class="hisaab-main" data-go="today">
        <span class="label">${u.todaySales}</span>
        <b class="figure" data-count="sales" data-value="${day.sales}">${rupee(day.sales)}</b>
      </button>
      ${truth || owedToday}
    </section>
    ${attentionHtml}
    <h2>${u.recent}</h2>
    <div class="list khata-card">${recent.map(entryHtml).join('') || emptyHtml()}</div>
    ${examples}
    ${empty ? '' : `<button type="button" class="tour-link" data-action="tour">${esc(u.tour)}<small>${esc(u.tourHint)}</small></button>`}`;
}

// Listening: private (on the phone only), the language packs, and hands-free mode.
function listenSettingsHtml() {
  const u = t();
  const names = { hi: 'हिन्दी', mr: 'मराठी', en: 'English' };
  const rows = ['hi', 'mr', 'en'].map((l) => {
    const st = app.speech[l];
    if (st === undefined) speechStatus(l).then((v) => { if (app.speech[l] !== v) { app.speech[l] = v; if (app.view === 'settings') renderView(); } });
    const viaHindi = l === 'mr' && st === 'unavailable' && app.speech.hi && app.speech.hi !== 'unavailable' && app.speech.hi !== 'unsupported';
    const label = viaHindi ? u.speechViaHindi : { available: u.speechReady, downloadable: u.speechCanDownload, downloading: u.speechDownloadingShort, unavailable: u.speechNotHere, unsupported: u.speechNotHere }[st] || '…';
    const btn = st === 'downloadable' ? `<button type="button" class="set-btn" data-action="speech-install" data-lang="${l}">${esc(u.speechDownload)}</button>` : '';
    return `<div class="lang-row"><span>${esc(names[l])}</span><span class="lang-state ${esc(st || '')}">${esc(label)}</span>${btn}</div>`;
  }).join('');
  const sw = (action, on, label, hint) => `<button type="button" class="set-row" data-action="${action}" role="switch" aria-checked="${on}"><span>${esc(label)}<small>${esc(hint)}</small></span><i class="switch" aria-hidden="true"></i></button>`;
  return `<div class="set-card rows">${sw('private-listen', privateListening(), u.privateListen, u.privateListenHint)}${sw('offline-only', offlineOnly(), u.offlineOnly, u.offlineOnlyHint)}</div>
    ${privateListening() ? `<div class="set-card lang-card">${rows}</div>` : ''}
    <div class="set-card rows" style="margin-top:8px">${sw('auto-listen', app.autoListen, u.autoListen, u.autoListenHint)}${app.autoListen ? sw('strict-wake', app.strictWake, u.strictWake, u.strictWakeHint) : ''}</div>`;
}

// Running as the installed app (home-screen icon), not in a browser tab.
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// The speaking voice: which of this phone's voices, and how fast. Hindi voices also read Marathi.
function voiceSettingsHtml() {
  const u = t();
  const list = voicesFor(app.lang);
  const chosen = voiceChoice(app.lang);
  const rate = voiceRate();
  const rates = [[0.85, u.rateSlow], [1, u.rateNormal], [1.15, u.rateFast]];
  return `<div class="set-card voice-card">
    <label class="set-label" for="voicePick">${esc(u.voiceTitle)}</label>
    ${list.length || aiVoiceAvailable() ? `<select id="voicePick" data-setting="voice"><option value="">${esc(u.voiceDefault)}</option>${aiVoiceAvailable() ? `<option value="${AI_VOICE}"${chosen === AI_VOICE ? ' selected' : ''}>${esc(u.voiceAi)}</option>` : ''}${list.map((v) => `<option value="${esc(v.name)}"${v.name === chosen ? ' selected' : ''}>${esc(v.name)}${v.local ? '' : ' ☁'}</option>`).join('')}</select>`
      : `<p class="set-hint">${esc(u.voiceNone)}</p>`}
    <div class="set-label">${esc(u.voiceRate)}</div>
    <div class="seg" role="radiogroup">${rates.map(([r, label]) => `<button type="button" role="radio" data-action="voice-rate" data-rate="${r}" aria-checked="${Math.abs(rate - r) < 0.01}">${esc(label)}</button>`).join('')}</div>
    <div class="set-actions"><button type="button" class="set-btn" data-action="voice-test">${esc(u.voiceTest)}</button></div>
  </div>`;
}

function settingsView() {
  const u = t();
  const names = { auto: u.auto, hi: 'हिन्दी', mr: 'मराठी', en: 'English' };
  const langs = ['auto', 'hi', 'mr', 'en'].map((l) => `<button type="button" class="set-row" data-lang="${l}" role="radio" aria-checked="${app.langMode === l}">
      <span>${esc(names[l])}${l === 'auto' ? `<small>${esc(u.autoHint)}</small>` : ''}</span><i class="radio" aria-hidden="true"></i></button>`).join('');
  return `<div class="set-head"><button type="button" class="back" data-tab="${app.lastView || 'home'}" aria-label="${esc(u.back)}">${ICON.back}</button><h2>${esc(u.settings)}</h2></div>
    <button type="button" class="tour-link wide" data-action="tour">${esc(u.tour)}<small>${esc(u.tourHint)}</small></button>
    <button type="button" class="tour-link wide" data-action="setup-again">${esc(u.setupAgain)}<small>${esc(u.setupAgainHint)}</small></button>
    <section class="set-group"><h3>${esc(u.sDrive)}</h3><div class="drive-slot">${driveSettingsHtml()}</div></section>
    <section class="set-group"><h3>${esc(u.sLanguage)}</h3><div class="set-card rows" role="radiogroup" aria-label="${esc(u.sLanguage)}">${langs}</div></section>
    <section class="set-group"><h3>${esc(u.sShop)}</h3><div class="set-card shop-card">
      <label class="set-label" for="shopName">${esc(u.shopName)}</label><input id="shopName" name="shopName" autocomplete="off" value="${esc(recall('bolkhata.shopName') || '')}">
      <label class="set-label" for="upiId">${esc(u.upiId)}</label><input id="upiId" name="upiId" autocomplete="off" inputmode="email" placeholder="shop@upi" value="${esc(recall('bolkhata.upiId') || '')}">
      <p class="set-hint">${esc(u.upiIdHint)}</p>
      <div class="set-actions"><button type="button" class="set-btn" data-action="shop-save">${esc(u.saveShort)}</button></div></div></section>
    <section class="set-group"><h3>${esc(u.sListen)}</h3>${listenSettingsHtml()}</section>
    <section class="set-group"><h3>${esc(u.sVoice)}</h3><div class="set-card"><p class="set-label">${esc(u.replyHow)}</p><div class="seg" role="radiogroup" aria-label="${esc(u.replyHow)}">${['voice', 'inbox', 'silent'].map((m) => `<button type="button" role="radio" aria-checked="${app.replyMode === m}" data-action="reply-mode" data-mode="${m}">${esc(u.replyModes[m])}</button>`).join('')}</div><p class="set-hint">${esc(u.replyHints[app.replyMode])}</p></div>
      ${voiceSettingsHtml()}</section>
    <section class="set-group"><h3>${esc(u.installTitle)}</h3><div class="set-card">${androidBrowser() && app.apkBuild ? `<div class="set-actions" style="margin-top:0"><a class="set-btn primary" href="${APK_URL}">${esc(u.apkDownload)}</a></div><p class="set-hint">${esc(u.apkHint)}</p>` : ''}${standalone() ? `<p class="drive-state on"><i></i>${esc(u.installed)}</p>`
      : `${installOffer ? `<div class="set-actions" style="margin-top:0"><button type="button" class="set-btn primary" data-action="install">${esc(u.install)}</button></div>` : ''}<p class="set-hint">${esc(u.installHow)}</p>`}</div></section>
    ${canNotify() ? `<section class="set-group"><h3>${esc(u.noteTitle)}</h3><div class="set-card rows"><button type="button" class="set-row" data-action="notes" role="switch" aria-checked="${notesOn()}"><span>${esc(u.noteSwitch)}<small>${esc(canRemind() ? u.noteHintApp : u.noteHintWeb)}</small></span><i class="switch" aria-hidden="true"></i></button></div></section>` : ''}
    <section class="set-group"><h3>${esc(u.version)}</h3><div class="set-card">${app.updateInfo
      ? `<p class="drive-state busy"><i></i>${esc(u.updateFound)}</p><div class="set-actions"><button type="button" class="set-btn primary" data-action="reload">${esc(u.updateNow)}</button></div>`
      : `<p class="set-hint" style="margin:0">${versionText(u)}</p><div class="set-actions"><button type="button" class="set-btn" data-action="check-update">${esc(app.updateCheck === 'checking' ? u.updateChecking : app.updateCheck === 'none' ? u.updateNone : u.updateCheck)}</button></div>`}</div></section>
    <section class="set-group"><h3>${esc(u.sKhata)}</h3><div class="set-card rows">
      <button type="button" class="set-row danger" data-action="reset"><span>${esc(u.reset)}</span></button>
      <button type="button" class="set-row danger" data-action="empty"><span>${esc(u.empty)}</span></button></div></section>`;
}

// The WhatsApp reminder: what is owed, since when, and a link that opens the customer's UPI app.
// WhatsApp does not make upi:// links tappable, so the link is an https page on this site (pay.html).
function remindMessage(c, owed, days) {
  const u = t();
  const shop = recall('bolkhata.shopName') || '';
  const vpa = recall('bolkhata.upiId') || '';
  const base = (isNative() ? SITE : new URL('./', location.href).href).replace(/\/?$/, '/');
  const link = vpa ? `${base}pay.html?${new URLSearchParams({ pa: vpa, pn: shop || 'BolKhata', am: (owed / 100).toFixed(2), tn: personName(c, 'en') })}` : '';
  return u.remindText(personName(c, app.lang), money(owed), { days, shop, link });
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
      <input name="oldUdhaar" type="number" inputmode="decimal" min="0" step="any" placeholder="${esc(u.oldUdhaarOptional)}" aria-label="${esc(u.oldUdhaarOptional)}">
      <button type="submit">${u.add}</button>
    </form></details>`;
  return `<h2>${u.tabs.customers} · ${u.totalUdhaar} ${rupee(L.totalUdhaar(s))}</h2>${addBox}<div class="list">${people.map((c) => {
    const b = bal.get(c.id);
    const text = b > 0 ? rupee(b) : b < 0 ? `${u.advance} ${rupee(-b)}` : u.owesNothing;
    const open = app.openCustomer === c.id;
    const days = b > 0 ? L.udhaarAge(s, c.id, new Date()) : null;
    const limit = L.limitOf(s, c.id);
    const over = limit != null && b > limit;
    const meta = [days != null ? u.daysOwed(days) : '', limit != null ? `${u.limitShort} ${rupee(limit)}` : ''].filter(Boolean).join(' · ');
    const remind = open && b > 0
      ? `<a class="remind" target="_blank" rel="noopener" href="https://wa.me/${c.phone ? `91${c.phone}` : ''}?text=${encodeURIComponent(remindMessage(c, b, days))}">${u.remind}</a>`
      : '';
    const history = open ? `<div class="history">${L.visibleEntries(s, { customerId: c.id, limit: 20 }).map(entryHtml).join('') || emptyHtml()}</div>` : '';
    return `<button type="button" class="person${open ? ' open' : ''}" data-customer="${c.id}" aria-expanded="${open}">
        <span><span class="name">${esc(personName(c, app.lang))}</span><br><span class="area">${esc([placeName(c, app.lang), meta].filter(Boolean).join(' · '))}</span></span>
        <span class="bal ${b > 0 ? 'red' : 'green'}">${text}${over ? `<small class="over">${esc(u.overLimit)}</small>` : ''}</span>
      </button>${remind}${history}`;
  }).join('')}</div>`;
}

function excelImportHtml() {
  const u = t();
  const bar = `<div class="import-bar">
    <button type="button" class="set-btn" data-action="import-pick">${esc(u.importExcel)}</button>
    <a href="#" class="import-tpl" data-action="import-template">${esc(u.importTemplate)}</a>
    <input type="file" id="excelFileInput" accept=".xlsx,.xls,.csv" hidden>
  </div>`;
  const done = app.importDone ? `<p class="import-done">${esc(app.importDone)}</p>` : '';
  const pv = app.importPreview;
  if (!pv) return bar + done;
  if (pv.loading) return `${bar}<section class="import-card"><p class="set-hint" style="margin:0">${esc(u.importLoading)}</p></section>`;
  if (pv.error) {
    return `${bar}<section class="import-card">
      <div class="import-head"><b>${esc(pv.fileName || '')}</b><button type="button" class="text-btn" data-action="import-cancel">${esc(u.importClose)}</button></div>
      <p class="import-err">${esc(pv.error)}</p></section>`;
  }
  const { ready, problems } = pv;
  const added = ready.filter((r) => r.action === 'add').length;
  const updated = ready.length - added;
  const breakdown = u.importBreakdown(added, updated);
  const probLine = (p) => `<li><b>${esc(u.importRow(p.row))}</b>: ${esc(p.reason)}</li>`;
  const probHtml = problems.length ? `<ul class="import-probs">${problems.slice(0, 30).map(probLine).join('')}</ul>${problems.length > 30
    ? `<details class="import-more"><summary>${esc(u.importMore(problems.length - 30))}</summary><ul class="import-probs">${problems.slice(30).map(probLine).join('')}</ul></details>` : ''}` : '';
  const itemLine = (r) => {
    const unit = UNIT_LABEL[r.unit]?.[app.lang] || r.unit;
    const stock = r.stockQ > 0 ? ` · ${esc(qty(r.stockQ, r.unit, app.lang))}` : '';
    const tag = r.action === 'update' ? ` <span class="import-tag">${esc(u.importUpdateTag)}</span>` : '';
    const note = r.notes.length ? `<small>${esc(r.notes.join(' · '))}</small>` : '';
    return `<li><span><b>${esc(r.name)}</b>${tag}${note}</span><span>${rupee(r.price)}/${esc(unit)}${stock}</span></li>`;
  };
  const noted = ready.filter((r) => r.notes.length);
  const shown = noted.length ? [...new Set([...ready.slice(0, 6), ...noted])] : ready.slice(0, 8);
  const readyHtml = shown.length ? `<ul class="import-list">${shown.slice(0, 30).map(itemLine).join('')}</ul>${ready.length > Math.min(shown.length, 30)
    ? `<p class="set-hint" style="margin:6px 0 0">+ ${ready.length - Math.min(shown.length, 30)}</p>` : ''}` : '';
  return `${bar}<section class="import-card" aria-live="polite">
    <div class="import-head"><b>${esc(pv.fileName || '')}</b><button type="button" class="text-btn" data-action="import-cancel">${esc(u.importClose)}</button></div>
    <div class="import-sum">
      <span class="pill ${ready.length ? 'ok' : ''}">${esc(u.importReady(ready.length))}</span>
      <span class="pill ${problems.length ? 'warn' : ''}">${esc(u.importProblems(problems.length))}</span>
    </div>
    ${breakdown ? `<p class="set-hint" style="margin:4px 0 0">${esc(breakdown)}</p>` : ''}
    ${probHtml}${readyHtml}
    <div class="set-actions">
      <button type="button" class="set-btn primary" data-action="import-confirm"${ready.length ? '' : ' disabled'}>${esc(u.importBtn(ready.length))}</button>
      <button type="button" class="set-btn" data-action="import-cancel">${esc(u.cancel)}</button>
    </div></section>`;
}

function stockView() {
  const s = app.state;
  const u = t();
  const levels = L.stockLevels(s);
  const ratio = (it) => (levels.has(it.id) ? levels.get(it.id) / Math.max(it.reorderAt * L.Q, 1) : Infinity);
  const items = [...s.items].sort((a, b) => ratio(a) - ratio(b) || itemName(a, app.lang).localeCompare(itemName(b, app.lang)));
  const rows = items.map((it) => {
    const q = levels.get(it.id);
    const counted = q != null;
    const low = counted && q <= it.reorderAt * L.Q;
    const unit = UNIT_LABEL[it.unit][app.lang];
    const last = L.lastPurchase(s, it.id);
    const margin = last ? it.price - last.perUnit : 0;
    const bought = last ? `<div class="sub">${u.buy} ${rupee(last.perUnit)}/${unit} · ${margin >= 0 ? u.margin : u.loss} ${rupee(Math.abs(margin))}${last.supplier ? ` · ${esc(u.fromWho(last.supplier))}` : ''}</div>` : '';
    const ex = counted && q > 0 ? L.latestExpiry(s, it.id) : null;
    const days = ex ? daysUntil(ex.expiry) : null;
    const expiry = ex ? `<div class="sub${days <= 30 ? ' expiring' : ''}">${u.expiry} ${esc(dateOf(ex.expiry, app.lang))}${days < 0 ? ` · ${u.expired}` : days <= 30 ? ` · ${u.expiresIn(days)}` : ''}</div>` : '';
    return `<div class="stock-item${low ? ' low' : ''}">
      <div><div class="name">${esc(itemName(it, app.lang))}</div>
      <div class="sub">${u.price} ${rupee(it.price)}/${unit}${it.reorderAt ? ` · ${u.reorderAt} ${qty(it.reorderAt * L.Q, it.unit, app.lang)}` : ''}</div>${bought}${expiry}</div>
      <div class="left${counted ? '' : ' uncounted'}">${counted ? qty(q, it.unit, app.lang) : esc(u.notCounted)}</div>
      <button type="button" class="edit-btn" data-edit-item="${it.id}" aria-label="${esc(u.edit)}" title="${esc(u.edit)}">${ICON.edit}</button>
    </div>${app.editItem === it.id ? `
    <form class="add-item edit-item" id="editItem" data-item="${it.id}" autocomplete="off">
      <label>${u.price} ₹/${unit}<input name="price" type="number" inputmode="decimal" min="0.01" step="any" required value="${it.price / 100}"></label>
      <label>${u.count} (${unit})<input name="count" type="number" inputmode="decimal" min="0" step="any"${counted ? ` required value="${q / L.Q}"` : ` placeholder="${esc(u.notCounted)}"`}></label>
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
  const resume = app.onboard?.paused ? `<button type="button" class="ob-resume" data-action="ob-resume">${esc(u.ob.resume)}</button>` : '';
  return `${resume}<h2>${u.tabs.stock}</h2>
    ${excelImportHtml()}
    <details class="add-box"${pre.itemId ? ' open' : ''}><summary>${u.stockArrived}</summary>
    <form class="add-item" id="stockIn" autocomplete="off">
      <select name="stockItem" required aria-label="${u.item}"><option value="">${u.chooseItem}</option>${choose}</select>
      <input name="q" type="number" inputmode="decimal" min="0.001" step="any" required placeholder="${esc(u.quantity)}" aria-label="${esc(u.quantity)}" value="${esc(qValue)}">
      <input name="cost" type="number" inputmode="decimal" min="0" step="any" placeholder="₹" aria-label="${esc(u.cost)}">
      <input name="supplier" class="wide" autocomplete="off" placeholder="${esc(u.supplierPlaceholder)}" aria-label="${esc(u.supplier)}">
      <label class="wide date-label">${u.expiryOptional}<input name="expiry" type="date"></label>
      <button type="submit">${u.next}</button>
    </form></details>
    <details class="add-box"${pre.name || app.openAddItem ? ' open' : ''}><summary>${u.addItem}</summary>
    <form class="add-item" id="addItem" autocomplete="off">
      <input name="name" required placeholder="${u.itemName}" aria-label="${u.itemName}" value="${esc(newName)}">
      <select name="unit" aria-label="${u.unit}">${unitOptions}</select>
      <input name="price" type="number" inputmode="decimal" min="0.5" step="0.5" required placeholder="₹" aria-label="${u.price}">
      <button type="submit">${u.add}</button>
    </form></details>
    ${stockAttentionHtml()}
    <div class="list">${rows}</div>`;
}

function stockAttentionHtml() {
  const s = app.state;
  const u = t();
  const short = L.shortages(s);
  const recount = L.needsRecount(s);
  if (!short.length && !recount.length) return '';
  const row = (label, sub) => `<div class="att-row"><b>${esc(label)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>`;
  return `<section class="stock-att">
    ${short.length ? `<h3>${esc(u.toOrder)}</h3>${short.map((x) => row(itemName(x.item, app.lang), [x.customerId ? personName(L.findCustomer(s, x.customerId), app.lang) : '', x.times > 1 ? u.askedTimes(x.times) : ''].filter(Boolean).join(' · '))).join('')}` : ''}
    ${recount.length ? `<h3>${esc(u.recount)}</h3>${recount.map((x) => row(itemName(x.item || L.findItem(s, x.itemId), app.lang), u.recountHint)).join('')}` : ''}
  </section>`;
}

// The Today tab's dashboard, made to be read at a glance:
//   1. a switch: today / 7 days / month / year
//   2. one big number (sales) and a plain sentence against the period before ("₹537 more than yesterday")
//   3. alert cards: a short title, the money involved, the full sentence, and ✓ to clear it once handled
//   4. four small tiles: cash in, UPI in, udhaar given, udhaar paid back
//   5. a bar chart of the days (or months); tap a bar to read that day
const LOCALE = { hi: 'hi-IN', mr: 'mr-IN', en: 'en-IN' };
const dateBit = (ms, opts) => new Date(ms).toLocaleDateString(LOCALE[app.lang] || 'en-IN', { ...opts, numberingSystem: 'latn' });

function dashboardHtml(now) {
  const s = app.state;
  const T = DIGEST_TEXT[app.lang] || DIGEST_TEXT.en;
  const D = DASH_TEXT[app.lang] || DASH_TEXT.en;
  const period = app.dashPeriod || 'day';
  const d = buildDigest(s, { day: now, now });
  const c = d.compare[PERIOD_COMPARE[period]];
  const wd = weekdayOf(now, app.lang);

  // "₹537 more than yesterday": money, not a percentage; nothing made up when there is no "before".
  const vsLine = (x, vs, quiet = false) => {
    if (!x.now && !x.before) return '';
    const dir = !x.before ? '' : x.diff > 0 ? 'up' : x.diff < 0 ? 'down' : '';
    const text = !x.before ? D.none : x.diff > 0 ? D.more(vs, rupee(x.diff)) : x.diff < 0 ? D.less(vs, rupee(-x.diff)) : D.same(vs);
    const arrow = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '';
    return `<p class="dash-vs ${dir}${quiet ? ' quiet' : ''}">${arrow ? `<span class="dash-arrow" aria-hidden="true">${arrow}</span>` : ''}${esc(text)}</p>`;
  };

  const tabs = `<div class="dash-tabs" role="tablist">${Object.entries(D.periods).map(([k, label]) =>
    `<button type="button" role="tab" aria-selected="${k === period}" data-action="dash-period" data-period="${k}">${esc(label)}</button>`).join('')}</div>`;

  const hero = `<section class="dash-hero">
      <span class="dash-label">${esc(D.sales[period])} · ${esc(T.bills(c.bills.now))}</span>
      <b class="dash-figure" data-count="dash-${period}" data-value="${c.sales.now}">${rupee(c.sales.now)}</b>
      ${vsLine(c.sales, D.vs[period])}
      ${period === 'day' ? vsLine(d.compare.lastWeekday.sales, D.weekdayVs(wd), true) : ''}
      ${period === 'day' && d.usual != null ? `<p class="dash-vs quiet">${esc(T.usual(wd, rupee(d.usual)))}</p>` : ''}
    </section>`;

  // Alerts are today's, whatever the period: they need a decision now.
  const live = d.alerts.filter((a) => !isCleared(app.nightly, a.id));
  const icon = { high: '!', warn: '!', info: 'i' };
  const card = (a) => `<article class="alert-card ${a.level}">
      <span class="alert-icon" aria-hidden="true">${icon[a.level]}</span>
      <div class="alert-body">
        <div class="alert-head"><b>${esc(D.title[a.kind] || a.kind)}</b><span class="alert-amt">${rupee(alertFigure(a))}</span></div>
        <p>${esc(alertText(a, s, app.lang))}</p>
        <div class="alert-foot"><time>${esc(timeOf(a.at, app.lang))}</time><button type="button" class="alert-ok" data-action="alert-ok" data-id="${esc(a.id)}">✓ ${esc(D.ok)}</button></div>
      </div>
    </article>`;
  const loud = live.filter((a) => a.level !== 'info');
  const soft = live.filter((a) => a.level === 'info');
  const alerts = live.length
    ? `<section class="dash-alerts" aria-label="${esc(T.alertsTitle)}">
        <h3>${esc(T.alertsTitle)} · ${live.length}</h3>
        ${loud.map(card).join('')}
        ${soft.length ? (loud.length ? `<details class="dash-more"><summary>${esc(D.small(soft.length))}</summary>${soft.map(card).join('')}</details>` : soft.map(card).join('')) : ''}
      </section>`
    : `<p class="dash-ok">✓ ${esc(T.noAlerts.replace(/\s*✔$/, ''))}</p>`;

  const tile = (key, label, value) => `<div class="dash-tile"><span>${esc(label)}</span><b data-count="dt-${period}-${key}" data-value="${value}">${rupee(value)}</b></div>`;
  const tiles = `<div class="dash-tiles">${tile('cash', D.tiles.cash, c.cash.now)}${tile('upi', D.tiles.upi, c.upi.now)}${tile('given', D.tiles.given, c.udhaar.now)}${tile('back', D.tiles.collected, c.collected.now)}</div>`;

  // The chart: one colour; the bar being read is dark, the rest light; a dashed line for the average.
  const bars = series(s, period, now);
  // The average counts from the first day (or month) with a sale: months before the shop used the
  // app would drag it down. Whole rupees; no line with a single bar to compare.
  const first = bars.findIndex((b) => b.sales > 0);
  const done = first < 0 ? [] : bars.slice(first).filter((b) => !b.future);
  const max = Math.max(1, ...bars.map((b) => b.sales));
  const avg = done.length > 1 ? Math.round(done.reduce((sum, b) => sum + b.sales, 0) / done.length / 100) * 100 : 0;
  const pick = bars.find((b) => b.key === app.dashPick) || bars.find((b) => b.current) || bars[bars.length - 1];
  const xLabel = (b, i) => (period === 'year' ? dateBit(b.from, { month: 'short' })
    : period === 'month' ? (i === 0 || (i + 1) % 7 === 0 || b.current ? String(i + 1) : '')
      : dateBit(b.from, { weekday: 'short' }));
  const when = (b) => (period === 'year' ? dateBit(b.from, { month: 'long', year: 'numeric' }) : dateBit(b.from, { weekday: 'short', day: 'numeric', month: 'short' }));
  const chart = `<section class="dash-chart">
      <h3>${esc(D.chart[period])}</h3>
      <div class="bars bars-${period}">
        ${avg ? `<div class="bar-avg" style="--at:${(avg / max).toFixed(3)}"><span>${esc(D.avg(rupee(avg)))}</span></div>` : ''}
        ${bars.map((b, i) => `<button type="button" class="bar${b.key === pick.key ? ' picked' : ''}${b.future ? ' future' : ''}" data-action="dash-pick" data-key="${b.key}" aria-label="${esc(D.tip(when(b), rupee(b.sales), b.bills))}"${b.future ? ' disabled' : ''}><span class="bar-plot"><span class="bar-fill" style="height:${b.sales ? Math.max(2, (b.sales / max) * 100).toFixed(1) : 0}%"></span></span><span class="bar-x">${esc(xLabel(b, i))}</span></button>`).join('')}
      </div>
      <p class="bar-tip">${esc(D.tip(when(pick), rupee(pick.sales), pick.bills))}</p>
    </section>`;

  return `<div class="dash">${tabs}${hero}${alerts}${tiles}${chart}</div>`;
}

function todayView() {
  const s = app.state;
  const u = t();
  const now = new Date();
  const day = L.dayStats(s, now);
  const list = L.visibleEntries(s).filter((v) => L.isSameDay(v.entry.at, now)).filter(notMatchedArrival);
  return `${dashboardHtml(now)}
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
  const added = fresh.see(app.state.entries.map((e) => e.id));
  const views = { home: homeView, customers: customersView, stock: stockView, today: todayView, settings: settingsView, inbox: inboxView, onboard: onboardView };
  // Pinned at the top of every screen: a newer version to load, and the red "not saved" bar.
  const update = (app.updateReady ? `<button type="button" class="update-bar" data-action="reload">${esc(t().updateReady)}</button>` : '')
    + (app.newApk ? `<a class="update-bar" href="${APK_URL}">${esc(t().newApk)}</a>` : '');
  const warning = app.unsaved ? `<div class="save-warning" role="alert">${esc(notSavedText())}</div>` : '';
  const alertBar = app.alertBar ? `<button type="button" class="alert-bar" data-action="open-alerts">⚠ ${esc(app.alertBar)}</button>` : '';
  const bars = update + warning + alertBar;
  $('view').innerHTML = (bars ? `<div class="top-bars">${bars}</div>` : '') + views[app.view]();
  $('view').dataset.view = app.view;
  document.body.classList.toggle('in-setup', app.view === 'onboard');
  // A new screen (or setup step) comes in with a short rise; re-renders of the same screen stay still.
  const screenKey = app.view === 'onboard' ? `onboard:${app.onboard?.step}` : app.view;
  if (screenKey !== app.lastScreen && !reduced()) {
    app.lastScreen = screenKey;
    const view = $('view');
    view.classList.remove('enter');
    void view.offsetWidth;
    view.classList.add('enter');
    clearTimeout(app.enterTimer);
    app.enterTimer = setTimeout(() => view.classList.remove('enter'), 900);
  } else app.lastScreen = screenKey;
  countUp($('view'), rupee);
  // A line was just written: bring it into sight so the shopkeeper sees it land.
  app.openAddItem = false;
  if (added.length) $('view').querySelector('.entry.fresh')?.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
}

// ---------- first-open onboarding (screens 0 to 7) ----------


function onboardSpokenText(step) {
  const o = t().ob;
  if (step === OB.START) return `${o.step0Title} ${o.step0Body}`;
  if (step === OB.LANG) return o.step1Speak;
  if (step === OB.SHOP) return `${o.step2Title}. ${o.step2Body}`;
  if (step === OB.DRIVE) return `${o.driveTitle} ${o.driveBody}`;
  if (step === OB.ITEMS) return o.step3Title;
  if (step === OB.UDHAAR) return `${o.step4Title}. ${o.step4Body}`;
  if (step === OB.REPLIES) return `${app.onboard?.restored ? `${app.onboard.restored} ` : ''}${o.step5Title} ${o.step5Body}`;
  const sample = firstSaleExample(app.state, app.lang, app.onboard?.firstCustomerId);
  return `${o.step6Title}. ${sample}`;
}

function speakOnboard() {
  if (!app.onboard || app.view !== 'onboard') return;
  stopSpeaking();
  if (app.muted || app.replyMode === 'silent' || !canSpeak()) return;
  speak(onboardSpokenText(app.onboard.step), app.lang).catch(() => {});
}

function setOnboardStep(step) {
  if (!app.onboard) app.onboard = newOnboardState();
  // No Google client ID in this copy: there is nothing to connect, so the Drive screen is passed by.
  if (step === OB.DRIVE && !driveAvailable()) step = OB.ITEMS;
  // The replies screen is gone from setup (spoken replies stay on; Settings changes it).
  if (step === OB.REPLIES) step = (app.onboard.step ?? 0) > OB.REPLIES ? OB.UDHAAR : OB.SALE;
  // Language is picked on the first screen, so its own screen is skipped too.
  if (step === OB.LANG) step = (app.onboard.step ?? 0) > OB.LANG ? OB.START : OB.SHOP;
  Object.assign(app.onboard, { step, paused: false });
  remember(ONBOARD_STEP_KEY, JSON.stringify({ step, firstCustomerId: app.onboard.firstCustomerId }));
  app.view = 'onboard';
  render();
  $('view').scrollTop = 0;
}

function closeOnboard({ markDone = true, nextView = 'home' } = {}) {
  if (markDone) remember(ONBOARD_KEY, '1');
  forget(ONBOARD_STEP_KEY);
  stopSpeaking();
  app.onboard = null;
  app.view = nextView;
  render();
}

function onboardView() {
  const ob = app.onboard || newOnboardState();
  const u = t();
  const o = u.ob;
  // Only the screens the shopkeeper actually sees get a dot.
  const shown = Array.from({ length: SETUP_LAST + 1 }, (_, i) => i).filter((i) => i !== OB.LANG && i !== OB.REPLIES && (i !== OB.DRIVE || driveAvailable()));
  const dots = shown.map((i) =>
    `<span class="ob-dot${i === ob.step ? ' on' : i < ob.step ? ' done' : ''}"${i === ob.step ? ' aria-current="step"' : ''}></span>`).join('');
  const back = ob.step > OB.START ? `<button type="button" class="ob-back" data-action="ob-back" aria-label="${esc(o.back)}" title="${esc(o.back)}">‹</button>` : '';
  const top = `<div class="ob-top">
    <div class="ob-top-left">${back}<div class="ob-dots" role="status" aria-label="${shown.indexOf(ob.step) + 1} / ${shown.length}">${dots}</div></div>
    <div class="ob-top-actions">
      <button type="button" class="icon-btn ob-say" data-action="ob-speak" aria-label="${esc(o.listen)}" title="${esc(o.listen)}">${ICON.sound}</button>
      <button type="button" class="text-btn ob-skip" data-action="ob-skip">${esc(o.skip)}</button>
    </div></div>`;

  let body = '';
  if (ob.step === OB.START) {
    const line = app.lang === 'en' ? 'Sunita took 2 kilo rice, paid by UPI' : app.lang === 'mr' ? 'सुनीताने 2 किलो तांदूळ घेतले, UPI ने' : 'सुनीता ने 2 किलो चावल लिया, UPI से';
    // The screen is redrawn often; the hero keeps its own clock so its animation plays once, through.
    app.heroStart ??= Date.now();
    const e = ((Date.now() - app.heroStart) / 1000).toFixed(2);
    const langPicks = [['hi', 'हिन्दी'], ['mr', 'मराठी'], ['en', 'English']];
    body = `<div class="ob-langbar" role="radiogroup" aria-label="Language · भाषा">${langPicks.map(([code, label]) => `<button type="button" class="ob-langchip" role="radio" aria-checked="${app.lang === code}" data-action="ob-lang" data-ob-lang="${code}">${label}</button>`).join('')}</div>
      <div class="ob-hero" aria-hidden="true" style="--e:-${e}s">
        <div class="ob-orb"><span class="ring r1"></span><span class="ring r2"></span><span class="ring r3"></span><svg viewBox="0 0 24 24"><path d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 1 0-7 0v6A3.5 3.5 0 0 0 12 15Z" fill="currentColor"/><path d="M18.5 11.5a6.5 6.5 0 0 1-13 0M12 18v3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></div>
        <p class="ob-said">“${esc(line)}”</p>
        <div class="ob-receipt"><div><b>${esc(app.lang === 'en' ? 'Sunita' : 'सुनीता')}</b><small>${esc(app.lang === 'en' ? 'Rice 2 kg' : app.lang === 'mr' ? 'तांदूळ 2 किलो' : 'चावल 2 किलो')}</small></div><div class="ob-amt">₹120 <span class="ob-tick">✔</span></div></div>
      </div>
      <h2>${esc(o.step0Title)}</h2><p class="ob-body">${esc(o.step0Body)}</p>
      <div class="ob-stack">
        <button type="button" class="ob-big primary" data-action="ob-own">${esc(o.ownShop)}</button>
        <button type="button" class="ob-big" data-action="ob-demo">${esc(o.seeDemo)}</button>
      </div>`;
  } else if (ob.step === OB.LANG) {
    const picks = [['hi', 'हिं'], ['mr', 'मरा'], ['en', 'EN']];
    body = `<h2>${esc(o.step1Title)}</h2>
      <div class="ob-langs" role="radiogroup" aria-label="${esc(u.sLanguage)}">
        ${picks.map(([code, label]) => `<button type="button" class="ob-lang" role="radio" aria-checked="${app.lang === code}" data-action="ob-lang" data-ob-lang="${code}">${label}</button>`).join('')}
      </div>
      <div class="ob-foot"><button type="button" class="ob-big primary" data-action="ob-next">${esc(o.next)}</button></div>`;
  } else if (ob.step === OB.SHOP) {
    body = `<form id="obShopForm" autocomplete="off">
      <h2>${esc(o.step2Title)}</h2><p class="ob-body">${esc(o.step2Body)}</p>
      <div class="set-card shop-card">
        <label class="set-label" for="obShopName">${esc(u.shopName)}</label>
        <input id="obShopName" name="shopName" placeholder="${esc(o.step2ShopPlaceholder)}" value="${esc(recall('bolkhata.shopName') || '')}">
        <label class="set-label" for="obUpiId">${esc(u.upiId)}</label>
        <input id="obUpiId" name="upiId" inputmode="email" placeholder="shop@upi" value="${esc(recall('bolkhata.upiId') || '')}">
      </div>
      <div class="ob-foot"><button type="submit" class="ob-big primary">${esc(o.next)}</button></div></form>`;
  } else if (ob.step === OB.DRIVE) {
    // Keep the khata on Google Drive: safe if the phone is lost, and a khata already on Drive comes back.
    const st = app.drive.linked ? 'linked' : ob.driveStatus;
    const note = st === 'working' ? o.driveWorking : st === 'failed' ? o.driveFailed : st === 'linked' ? o.driveLinked : '';
    body = `<h2>${esc(o.driveTitle)}</h2><p class="ob-body">${esc(o.driveBody)}</p>
      ${note ? `<p class="ob-note${st === 'failed' ? ' bad' : ''}" role="status">${esc(note)}</p>` : ''}
      <div class="ob-stack">
        ${st === 'linked' ? '' : `<button type="button" class="ob-big primary" data-action="ob-drive"${st === 'working' ? ' disabled' : ''}>${esc(o.driveConnect)}</button>`}
        <button type="button" class="ob-big${st === 'linked' ? ' primary' : ''}" data-action="ob-next">${esc(st === 'linked' ? o.next : o.driveLater)}</button>
      </div>`;
  } else if (ob.step === OB.ITEMS) {
    body = `<h2>${esc(o.step3Title)}</h2>
      <div class="ob-ways">
        <button type="button" class="ob-way" data-action="ob-way-excel"><b>📄 ${esc(o.wayExcel)}</b><small>${esc(o.wayExcelHint)}</small></button>
        <div class="ob-way voice"><div><b>${esc(o.wayVoice)}</b><small>${esc(o.wayVoiceHint)}</small></div>
          <button type="button" class="set-btn primary" data-action="ob-voice-stock">${esc(o.wayVoicePlay)}</button></div>
        <button type="button" class="ob-way" data-action="ob-way-form"><b>${esc(o.wayForm)}</b><small>${esc(o.wayFormHint)}</small></button>
        <button type="button" class="ob-way" data-action="ob-next"><b>${esc(o.wayLater)}</b><small>${esc(o.wayLaterHint)}</small></button>
      </div>
      ${ob.voiceTry ? `<div class="ob-foot"><button type="button" class="ob-big primary" data-action="ob-next">${esc(o.next)}</button></div>` : ''}`;
  } else if (ob.step === OB.UDHAAR) {
    const rows = ob.udhaarRows.map((r, i) => `<div class="ob-udhaar-row">
      <input type="text" data-ob-row="${i}" data-ob-field="name" placeholder="${esc(u.customerName)}" aria-label="${esc(u.customerName)}" value="${esc(r.name)}">
      <input type="number" inputmode="decimal" min="0" step="any" data-ob-row="${i}" data-ob-field="amount" placeholder="${esc(o.udhaarAmount)}" aria-label="${esc(o.udhaarAmount)}" value="${esc(r.amount)}">
      ${ob.udhaarRows.length > 1 ? `<button type="button" class="ob-del" data-action="ob-udhaar-del" data-ob-row="${i}" aria-label="${esc(o.removeRow)}">×</button>` : ''}
    </div>`).join('');
    body = `<form id="obUdhaarForm" autocomplete="off">
      <h2>${esc(o.step4Title)}</h2><p class="ob-body">${esc(o.step4Body)}</p>
      <div class="ob-udhaar-list">${rows}</div>
      <button type="button" class="set-btn ob-add-row" data-action="ob-udhaar-add">${esc(o.udhaarAddRow)}</button>
      <div class="ob-foot"><button type="submit" class="ob-big primary">${esc(o.next)}</button></div></form>`;
  } else if (ob.step === OB.REPLIES) {
    const voiceOn = app.replyMode === 'voice' && !app.muted;
    body = `${ob.restored ? `<p class="ob-note" role="status">${esc(ob.restored)}</p>` : ''}<h2>${esc(o.step5Title)}</h2><p class="ob-body">${esc(o.step5Body)}</p>
      <div class="ob-stack" role="radiogroup" aria-label="${esc(u.replyHow)}">
        <button type="button" class="ob-big choice" role="radio" aria-checked="${voiceOn}" data-action="ob-reply" data-mode="voice">${esc(o.voiceOn)}</button>
        <button type="button" class="ob-big choice" role="radio" aria-checked="${!voiceOn}" data-action="ob-reply" data-mode="silent">${esc(o.voiceOff)}</button>
      </div>
      <div class="ob-foot"><button type="button" class="ob-big primary" data-action="ob-next">${esc(o.next)}</button></div>`;
  } else {
    const sample = firstSaleExample(app.state, app.lang, ob.firstCustomerId);
    body = `<h2>${esc(o.step6Title)}</h2><p class="ob-body">${esc(o.step6Body)}</p>
      <button type="button" class="ob-sample" data-action="ob-try-sale">“${esc(sample)}”</button>
      <div class="ob-foot"><button type="button" class="ob-big primary" data-action="ob-finish">${esc(o.done)}</button></div>`;
  }
  return `<section class="onboard">${top}${body}</section>`;
}

// ---------- lazy Excel loader and import handlers ----------

let xlsxPromise = null;
function loadSheetJs() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (xlsxPromise) return xlsxPromise;
  xlsxPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = './vendor/xlsx.mini.min.js';
    script.onload = () => {
      if (window.XLSX) resolve(window.XLSX);
      else { xlsxPromise = null; reject(new Error('missing_xlsx')); }
    };
    script.onerror = () => { xlsxPromise = null; reject(new Error('missing_xlsx')); };
    document.head.appendChild(script);
  });
  return xlsxPromise;
}

async function handleExcelFile(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  app.importDone = '';
  app.importPreview = { fileName: file.name, loading: true, error: null, ready: [], problems: [] };
  renderView();
  let XLSX;
  try {
    XLSX = await loadSheetJs();
  } catch {
    app.importPreview = { fileName: file.name, loading: false, error: t().importNoLib, ready: [], problems: [] };
    renderView();
    return;
  }
  // The small SheetJS build has no reader for the old .xls format: say how to save it as .xlsx.
  if (/\.xls$/i.test(file.name)) {
    app.importPreview = { fileName: file.name, loading: false, error: t().importOldXls, ready: [], problems: [] };
    renderView();
    return;
  }
  try {
    // A CSV goes in as text, cells kept as written (see CSV_READ in import.js).
    const wb = isCsvFile(file.name, file.type)
      ? XLSX.read(stripBom(await file.text()), CSV_READ)
      : XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const first = wb.SheetNames[0];
    const ws = first ? wb.Sheets[first] : null;
    const rows = ws ? XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true }) : [];
    const parsed = parseImportRows(rows, app.state, { lang: app.lang });
    app.importPreview = { fileName: file.name, loading: false, error: null, ...parsed };
  } catch {
    app.importPreview = { fileName: file.name, loading: false, error: t().importReadError, ready: [], problems: [] };
  }
  renderView();
}

function confirmExcelImport() {
  const pv = app.importPreview;
  if (!pv || !pv.ready.length) return;
  const res = applyImport(app.state, pv.ready, { now: new Date() });
  app.state = res.state;
  app.importPreview = null;
  app.importDone = persist() ? t().importDone(res.added, res.updated, res.stockEntries) : notSavedText();
  if (app.onboard?.paused) { app.onboard.paused = false; setOnboardStep(OB.UDHAAR); return; }
  render();
}

function downloadImportTemplate() {
  const blob = new Blob([buildTemplateCsv()], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'bolkhata-items-template.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderTabs() {
  const icons = { home: ICON.khata, customers: ICON.people, stock: ICON.box, today: ICON.calendar };
  const nav = $('tabs');
  // The marker stays one element across draws, so it can slide to the new tab.
  if (!nav.querySelector('.tab-pill')) nav.innerHTML = '<span class="tab-pill" aria-hidden="true"></span><div class="tab-row"></div>';
  const at = Object.keys(t().tabs).indexOf(app.view);
  nav.classList.toggle('none', at < 0); // Settings is not a tab
  nav.style.setProperty('--i', String(Math.max(at, 0)));
  nav.querySelector('.tab-row').innerHTML = Object.entries(t().tabs).map(([key, label]) =>
    `<button type="button" data-tab="${key}" ${app.view === key ? 'aria-current="page"' : ''}><span class="tab-ico" aria-hidden="true">${icons[key]}</span>${label}</button>`).join('');
}

let dockTimer = 0;
function renderDock() {
  const u = t();
  const parts = [];
  if (app.arrivalOffer) parts.push(`<div class="offer-btns"><button type="button" class="set-btn primary" data-action="offer-yes">${esc(u.yesSave)}</button><button type="button" class="set-btn" data-action="offer-no">${esc(u.noLeave)}</button></div>`);
  if (app.notice) parts.push(`<div class="notice">${esc(app.notice)}${app.noticeAction ? ` <button type="button" class="notice-btn" data-action="${esc(app.noticeAction.action)}">${esc(app.noticeAction.label)}</button>` : ''}</div>`);
  if (app.ignored) parts.push(`<div class="ignored" title="${esc(u.ignoredHint)}">${esc(u.ignored)}: “${esc(app.ignored)}”</div>`);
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
  $('status').textContent = !hasRecognition() ? u.noMic : app.status === 'idle' ? '' : u.status[app.status];
  // Nothing waiting on an answer: let the last exchange fade out instead of covering the list.
  clearTimeout(dockTimer);
  if (!app.pending && !app.udhaarOffer && !app.arrivalOffer && !app.noticeAction && app.status === 'idle' && (app.reply || app.heard || app.notice)) {
    dockTimer = setTimeout(() => {
      talk.classList.add('leaving');
      setTimeout(() => { talk.classList.remove('leaving'); Object.assign(app, { reply: '', heard: '', notice: '', noticeAction: null }); renderDock(); }, 220);
    }, 4000);
  }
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

// Cash / UPI / card, as three chips on the card.
function payHowHtml(req) {
  const u = t();
  const now = req.via === 'upi' || req.upiPaid ? 'upi' : req.via === 'card' ? 'card' : 'cash';
  const chip = (v, label) => `<button type="button" role="radio" data-action="pay-how" data-via="${v}" aria-checked="${now === v}">${esc(label)}</button>`;
  return `<div class="pay-how"><span class="set-label">${esc(u.payHow)}</span><div class="seg" role="radiogroup" aria-label="${esc(u.payHow)}">${chip('cash', u.payCash)}${chip('upi', 'UPI')}${chip('card', u.payCard)}</div></div>`;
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
    sheet.innerHTML = `<div class="sheet-body"><h3>${req.tapped ? u.removeThisTitle : u.removeTitle}</h3><p>${esc(app.reply)}</p></div>${actionsHtml(true)}`;
    return;
  }

  const isReturn = req.intent === 'return';
  let html = `<h3>${isReturn ? u.returnTitle : u.confirmTitle}</h3>${req.heard ? `<p class="heard">“${esc(req.heard)}”</p>` : ''}`;
  // The money comes first, so the numbers to check are seen without scrolling the card.
  if (d && req.intent === 'sale' && d.change > 0) html += `<p class="change-due">${esc(u.changeDue(rupee(d.change), rupee(d.tendered)))}</p>`;
  if (d && req.intent === 'sale') html += `<div class="totals"><div>${u.total}<b>${rupee(d.total)}</b>${d.discount ? `<small>${rupee(d.subtotal)} − ${rupee(d.discount)}</small>` : ''}</div><div>${u.paid}<b>${rupee(d.paid)}</b>${d.upiPaid != null && d.upiPaid < d.paid ? `<small>UPI ${rupee(d.upiPaid)} + ${rupee(d.paid - d.upiPaid)}</small>` : ''}</div><div class="${d.udhaar ? 'red' : ''}">${u.udhaar}<b>${rupee(d.udhaar)}</b></div></div>`;
  if (d && req.intent === 'payment') html += `<div class="totals"><div>${u.after}<b>${rupee(L.balanceOf(s, d.customerId) - d.amount)}</b></div></div>`;
  // Udhaar said by voice ("Sunita ka 300 udhaar likh do"): the amount and what they will owe.
  if (d && req.intent === 'udhaar_add') html += `<div class="totals"><div class="red">${u.udhaar}<b>${rupee(d.amount)}</b></div><div>${u.after}<b>${rupee(L.balanceOf(s, d.customerId) + d.amount)}</b></div></div>`;
  if (d && isReturn) html += `<div class="totals"><div>${u.returnAmount}<b>${rupee(d.amount)}</b></div>${d.customerId && d.refund === 'udhaar' ? `<div>${u.after}<b>${rupee(L.balanceOf(s, d.customerId) - d.amount)}</b></div>` : ''}</div>`;
  if (req.intent !== 'stock_in') {
    html += `<div class="field"><label for="cardCustomer">${u.customer}</label><select id="cardCustomer" data-field="customer">${customerOptions(req, req.intent === 'sale' || isReturn)}</select>`;
    if (req.customer?.status === 'new') {
      const shown = (app.lang !== 'en' && req.customer.local) || req.customer.name || '';
      html += `<input id="cardNewName" type="text" data-field="newName" value="${esc(shown)}" placeholder="${esc(u.namePlaceholder)}" autocomplete="off" enterkeyhint="done">`;
    }
    html += '</div>';
  }
  if (req.intent === 'sale' || req.intent === 'stock_in' || isReturn) {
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
        <span class="amt">${priced && (req.intent === 'sale' || isReturn) && priced.amount != null ? rupee(priced.amount) : esc(unit)}</span>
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
    // How it was paid: set from what was said, one tap to fix. Card and cash are never chased in the bank.
    if (!d || d.paid > 0) html += payHowHtml(req);
    // Split payment: how much of it came by UPI (the rest was cash); a discount off the bill.
    if (req.upiPaid != null) html += `<div class="field"><label for="cardUpi">${u.upiPart} (₹)</label><input id="cardUpi" type="number" inputmode="decimal" min="0" data-field="upiPaid" value="${req.upiPaid / 100}"></div>`;
    html += req.discount != null
      ? `<div class="field"><label for="cardDiscount">${u.discount} (₹)</label><input id="cardDiscount" type="number" inputmode="decimal" min="0" data-field="discount" value="${req.discount / 100}"></div>`
      : `<button type="button" class="text-btn" data-action="add-discount">${esc(u.addDiscount)}</button>`;
  }
  if (isReturn) {
    const pick = (mode, label) => `<button type="button" class="quick" data-action="refund-${mode}" aria-pressed="${req.refund === mode}">${esc(label)}</button>`;
    html += `<div class="refund-row">${req.customer ? pick('udhaar', u.refundUdhaar) : ''}${pick('cash', u.refundCash)}</div>`;
  }
  if (req.intent === 'payment') html += payHowHtml(req);
  if (req.intent === 'set_limit') html += `<div class="totals"><div>${u.limitSet}<b>${req.amount != null ? rupee(req.amount) : '—'}</b></div><div>${u.balanceNow}<b>${d?.customerId ? rupee(L.balanceOf(s, d.customerId)) : '—'}</b></div></div>`;
  if (req.intent === 'payment' || req.intent === 'udhaar_add' || req.intent === 'set_limit') {
    html += `<div class="field"><label for="cardAmount">${u.amount} (₹)</label><input id="cardAmount" type="number" inputmode="decimal" min="0" data-field="amount" value="${req.amount != null ? req.amount / 100 : ''}"></div>`;
  }
  if (req.intent === 'stock_in') {
    html += `<div class="field"><label for="cardCost">${u.cost} (₹)</label><input id="cardCost" type="number" inputmode="decimal" min="0" data-field="cost" value="${req.cost != null ? req.cost / 100 : ''}"></div>`;
    html += `<div class="field"><label for="cardSupplier">${u.supplier}</label><input id="cardSupplier" type="text" data-field="supplier" autocomplete="off" placeholder="${esc(u.supplierPlaceholder)}" value="${esc(req.supplier || '')}"></div>`;
    html += `<div class="field"><label for="cardExpiry">${u.expiryOptional}</label><input id="cardExpiry" type="date" data-field="expiry" value="${esc(req.expiry || '')}"></div>`;
  }
  if (!d) html += `<p class="card-error">${u.errors[p.error] || u.errors.error}</p>`;
  sheet.innerHTML = `<div class="sheet-body">${html}</div>${actionsHtml(Boolean(d))}`;
}

function actionsHtml(canSave) {
  const u = t();
  return `<div class="actions">
    <button type="button" class="btn-save" data-action="save"${canSave ? '' : ' disabled'}>${u.save}</button>
    <button type="button" class="btn-cancel" data-action="cancel">${u.cancel}</button>
    <p class="say-yes">${esc(u.sayYes)}</p>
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
  (app.cardEdits ||= new Set()).add(field);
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
    if (field === 'discount') req.discount = num >= 0 ? Math.round(num * 100) : 0;
    if (field === 'upiPaid') req.upiPaid = num >= 0 ? Math.round(num * 100) : null;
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
  if (out.notUnderstood && !app.pending && app.view !== 'onboard') app.view = 'home';
  // "लिख दिया" would be untrue if the khata could not be written: say so instead.
  if (changed && !persist() && out.saved) app.reply = notSavedText(out.lang || app.lang);
  app.lastSavedId = out.saved ? out.state.entries.at(-1)?.id : null;
  if (out.show && !out.saved) {
    app.view = out.show.view;
    if (out.show.customerId) app.openCustomer = out.show.customerId;
  }
  if (out.action === 'remind' && out.remind?.customerId) {
    app.view = 'customers';
    app.openCustomer = out.remind.customerId;
  }
  render();
  return app.reply;
}

async function sayAloud(text, lang) {
  if (text && app.replyMode !== 'voice' && !app.pending && !app.udhaarOffer && !app.arrivalOffer) {
    keepReply(text, lang);
    app.status = 'idle';
    renderDock();
    autoResume();
    return;
  }
  if (app.muted || !canSpeak() || !text) {
    app.status = 'idle';
    renderDock();
    autoResume();
    return;
  }
  app.lastSaid = text;
  if (app.listening) stopListening(); // never hear our own voice
  app.status = 'speaking';
  renderDock();
  await speak(text, lang);
  app.status = 'idle';
  renderDock();
  autoResume();
}

// ---------- the inbox: replies kept instead of spoken ----------
function saveInbox() {
  app.inbox = app.inbox.slice(-60);
  try { localStorage.setItem('bolkhata.inbox', JSON.stringify(app.inbox)); } catch { /* full: kept for this visit */ }
}

function keepReply(text, lang) {
  const last = app.inbox.at(-1);
  if (last && last.text === text && Date.now() - last.at < 5000) return; // the same reply twice
  app.inbox.push({ id: `r${Date.now().toString(36)}`, text, lang, at: Date.now(), entryId: app.lastSavedId || null, heard: app.heard || '', read: false });
  app.lastSavedId = null;
  saveInbox();
  renderHeader();
  if (document.hidden) notify(NOTE.reply, t().inbox, text).catch(() => {});
}

// "Read them all": unread replies, oldest first, in one go.
async function readInbox() {
  const todo = app.inbox.filter((x) => !x.read);
  todo.forEach((x) => { x.read = true; });
  saveInbox();
  renderHeader();
  if (app.view === 'inbox') renderView();
  if (!canSpeak() || !todo.length) return;
  if (app.listening) stopListening();
  app.status = 'speaking';
  renderDock();
  for (const x of todo) await speak(x.text, x.lang || app.lang);
  app.status = 'idle';
  renderDock();
  autoResume();
}

function inboxView() {
  const u = t();
  const items = [...app.inbox];
  const unread = items.filter((x) => !x.read).length;
  const rows = items.map((x) => {
    const e = x.entryId ? L.findEntry(app.state, x.entryId) : null;
    const canEdit = e && EDITABLE.has(e.type) && !L.isReversed(app.state, e.id);
    return `<article class="inbox-item${x.read ? '' : ' unread'}">
      <div class="row"><time>${esc(timeOf(new Date(x.at).toISOString(), app.lang))}</time>${canEdit ? `<button type="button" class="set-btn" data-action="inbox-edit" data-entry="${e.id}">${esc(u.changeEntry)}</button>` : ''}</div>
      <p>${esc(x.text)}</p>${x.heard ? `<div class="heard">“${esc(x.heard)}”</div>` : ''}
    </article>`;
  }).join('');
  return `<h2>${esc(u.inbox)}</h2>
    <div class="set-actions">${app.replyMode === 'inbox' && unread ? `<button type="button" class="set-btn primary" data-action="inbox-read">${esc(u.readAll(unread))}</button>` : ''}${items.length ? `<button type="button" class="set-btn" data-action="inbox-clear">${esc(u.clearInbox)}</button>` : ''}</div>
    <div class="list">${rows || `<p class="empty">${esc(u.inboxEmpty)}</p>`}</div>`;
}

// Chrome gives up to three guesses. With nothing in progress, use the first
// guess that makes sense ("cheeni" heard as "chini" or "Cheeni").
function pickBest(guesses) {
  if (app.pending || guesses.length === 1) return guesses[0];
  return guesses.find((g) => parseUtterance(g, app.state).intent !== 'unknown') || guesses[0];
}

// follow: false for the example buttons. Tapping an example is not choosing a
// language, so the reply stays in the language on screen and nothing switches.
// What a reading of a sentence comes to, to compare the AI's with the rules': who, what,
// how much, and how it was paid. Two readings that match here make the same card.
function readingOf(o) {
  const r = o?.pending?.req;
  if (!r) return o?.notUnderstood ? 'none' : `answer:${o?.say || ''}`;
  const lines = (r.lines || []).map((l) => `${l.itemId || l.spoken || '?'}:${l.q ?? ''}:${l.amount ?? ''}`).sort().join(',');
  return [r.intent, r.customer?.id || r.customer?.status || '', lines, r.amount ?? '', r.paidMode || '', r.paid ?? '', r.via || '', r.discount ?? '', r.upiPaid ?? '', r.refund || ''].join('|');
}

// ---------- what the app missed ----------
// Sentences it could not read, and cards the shop had to fix or cancel. Kept on the phone
// (last 200) and sent to the server's log (/api/log), so the parser can learn them.
const MISS_KEY = 'bolkhata.misses';
function noteMiss(kind, extra = {}) {
  const entry = { kind, at: new Date().toISOString(), lang: app.lang, version: VERSION.commit || 'local', app: isNative() ? 'android' : 'web', ...extra };
  try {
    const list = JSON.parse(localStorage.getItem(MISS_KEY) || '[]');
    list.push(entry);
    localStorage.setItem(MISS_KEY, JSON.stringify(list.slice(-200)));
  } catch { /* not kept */ }
  if ((!isNative() || API) && navigator.onLine && !offlineOnly()) {
    fetch(`${API}/api/log`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(entry), keepalive: true }).catch(() => {});
  }
}

async function handleUtterance(text, { voice, follow = true }) {
  const heard = String(text || '').trim();
  if (!heard) return;
  app.heard = heard;
  app.notice = '';
  app.spoke = true;
  if (app.udhaarOffer && !app.pending && await answerUdhaarOffer(heard)) return;
  if (app.arrivalOffer && !app.pending) {
    const yn = parseYesNo(heard).answer;
    if (yn) { await answerArrivalOffer(yn === 'yes', heard); return; }
    app.arrivalOffer = null;
  }
  app.status = 'thinking';
  renderDock();
  const wasIdle = !app.pending;
  // The app's own reader: instant, offline, and the one that runs every follow-up answer.
  let out;
  try {
    out = respond(app.state, app.pending, heard, { now: new Date(), lang: app.lang, lock: app.langMode !== 'auto' || !follow });
  } catch (err) {
    console.error(err);
    out = { state: app.state, pending: null, say: t().error, lang: app.lang, notUnderstood: true };
  }
  // Money is never decided by the AI over the rules:
  //  - the rules made a ready card (who, what, how much, how paid): that card, at once. The AI
  //    reads it in the background only to log a difference, so the rules can learn;
  //  - the rules did not understand, or still need to ask: the AI's card, if it has one
  //    ("AI से समझा, जाँच लीजिए"), and the miss is logged;
  //  - the AI is off, slow or unsure: the rules' reply.
  // Questions the rules answered ("Sunita ka kitna?") never wait for the AI.
  const question = !out.notUnderstood && !out.pending && !out.saved;
  const ready = out.pending?.kind === 'confirm';
  const aiCan = wasIdle && aiReady() && navigator.onLine && !question && out.action !== 'bank_check';
  if (aiCan && ready) {
    const rules = readingOf(out);
    askAi(heard, out.lang || app.lang).then((viaAi) => {
      if (viaAi && readingOf(viaAi) !== rules) noteMiss('disagree', { heard, rules, aiRead: readingOf(viaAi), kept: 'rules' });
    }).catch(() => {});
  } else if (aiCan) {
    const viaAi = await askAi(heard, out.lang || app.lang);
    if (viaAi?.pending || (viaAi && out.notUnderstood)) {
      noteMiss(out.notUnderstood ? 'not_understood' : 'rules_asked', { heard, ai: true, reply: viaAi.say || '' });
      out = viaAi;
    } else if (out.notUnderstood) noteMiss('not_understood', { heard, reply: out.say || '' });
  } else if (out.notUnderstood) noteMiss('not_understood', { heard, reply: out.say || '' });
  if (app.pending?.req?.heard !== out.pending?.req?.heard) app.cardEdits = null; // a new card
  if (out.action === 'bank_check') {
    applyOutcome(out, { follow });
    await runBankCheck('');
    return;
  }
  const reply = applyOutcome(out, { follow });
  await sayAloud(reply, out.lang || app.lang);
  // Keep the conversation going hands-free: listen for the answer by itself.
  const p = app.pending;
  const canHearNow = (privateListening() && !app.onlineOnce) || navigator.onLine;
  if (voice && p && !p.idle && !p.card && canListen() && canHearNow) listenAfterPause();
  else autoResume();
}

// ---------- payment truth: money arriving, bank checks, unpaid UPI ----------

const nameFor = (id, lang = app.lang) => (id ? personName(L.findCustomer(app.state, id), lang) : '');

// Money reported by a soundbox line, a payment alert (Android app) or a bank SMS.
async function announceArrival(arrival, { now = new Date() } = {}) {
  const lang = app.lang;
  const R = replies(lang);
  let out;
  try {
    out = addArrival(app.state, arrival, { now });
  } catch (err) {
    console.error(err);
    return;
  }
  app.state = out.state;
  persist();
  app.reply = out.matched ? R.paymentArrived(nameFor(out.matched.customerId, lang), money(out.matched.amount)) : R.paymentNoSale(money(arrival.amount), arrival.payer);
  if (!out.matched && out.offerPayment) {
    app.arrivalOffer = { kind: 'offer', arrivalId: out.entry.id };
    app.reply = R.offerPayment(nameFor(out.offerPayment.customerId, lang), money(out.offerPayment.amount));
  } else if (!out.matched && out.combo?.length) {
    app.arrivalOffer = { kind: 'combo', arrivalId: out.entry.id, entryIds: out.combo };
    app.reply = R.combo(out.combo.map((id) => money(L.findEntry(app.state, id)?.paid ?? 0)));
  }
  // The shop is not looking at the app: tell them on the phone's notification shade.
  if (document.hidden) notify(NOTE.upi, t().noteUpiTitle, app.reply).catch(() => {});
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
// "Suresh ne 800 UPI se diye, jama karun?" / "60 + 90 milakar?": haan saves it, nahi leaves it.
async function answerArrivalOffer(yes, heard = '') {
  const offer = app.arrivalOffer;
  app.arrivalOffer = null;
  const R = replies(app.lang);
  if (yes) {
    try {
      const now = new Date();
      app.state = (offer.kind === 'offer' ? acceptOffer(app.state, offer.arrivalId, { now, heard }) : acceptCombo(app.state, offer.arrivalId, offer.entryIds, { now, heard })).state;
      persist();
      app.reply = R.saved || t().done;
    } catch (err) {
      console.error(err);
      app.reply = t().error;
    }
  } else app.reply = R.leftAsIs;
  render();
  await sayAloud(app.reply, app.lang);
}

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

// Where /api lives: this site on the web; the Vercel address inside the Android app.
// The AI key stays on that server (Vercel environment variables), never on the phone.
const API = isNative() ? SITE.replace(/\/$/, '') : '';
app.ai = false;
if (!isNative() || API) {
  fetch(`${API}/api/health`).then((r) => (r.ok ? r.json() : null)).then((h) => {
    app.ai = Boolean(h?.llm);
    // The AI voice needs the OpenRouter key on the server.
    if (h?.providers?.includes('openrouter')) setSpeakUrl(`${API}/api/speak`);
    if (app.view === 'settings') renderView();
  }).catch(() => {});
}
// "Nothing leaves the phone" (Settings): no AI reading, no miss log, no AI voice.
const offlineOnly = () => recall('bolkhata.offlineOnly') === '1';
const aiReady = () => app.ai && !offlineOnly();
try { localStorage.removeItem('bolkhata.aiKey'); } catch { /* nothing kept */ }

async function askAi(heard, lang) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000); // Groq 1.5 s, Gemini 2 s, OpenRouter 2.5 s
  try {
    let answer = null;
    if (app.ai) {
      const res = await fetch(`${API}/api/parse`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ text: heard, context: aiContext(app.state) }),
      });
      const body = await res.json();
      answer = body?.ok ? body.result : null;
    }
    const p = answer ? fromAi(answer, app.state, lang) : null;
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

// ---------- listening ----------
// Private (default): speech becomes text on this phone; no audio leaves it. If this phone
// cannot do that for the language yet, the app downloads it, or says so (never sends audio
// out unless the owner allows it in Settings).
// Hands-free (Settings): one session that keeps listening across sentences; the ear (listen-filter.js)
// joins sentences that come in pieces, drops repeats, and decides
// what is meant for the khata and drops the rest of the shop's talk on the phone.
app.autoListen = recall('bolkhata.autoListen') === '1';
app.strictWake = recall('bolkhata.strictWake') === '1';
app.speech = {};
let autoTimer = null;
let errorStreak = [];

// The language to listen in on the phone: the shop's own, or Hindi for Marathi where the phone
// has no Marathi pack (same script; the reader knows Marathi words). null = not ready yet.
async function localLang(lang) {
  const own = app.speech[lang] = await speechStatus(lang);
  if (own === 'available') return lang;
  if (lang === 'mr' && own === 'unavailable') {
    const hi = app.speech.hi = await speechStatus('hi');
    if (hi === 'available') return 'hi';
    return (await localReady('hi', hi)) ? 'hi' : null;
  }
  return (await localReady(lang, own)) ? lang : null;
}

async function localReady(lang, known) {
  const u = t();
  const status = app.speech[lang] = known ?? await speechStatus(lang);
  if (status === 'available') return true;
  const names = { hi: 'हिन्दी', mr: 'मराठी', en: 'English' };
  if (status === 'downloadable') {
    const started = navigator.onLine && await installSpeech(lang);
    app.speech[lang] = started ? 'downloading' : status;
    // Why it could not start: no internet for the one-time download, or the browser refused.
    app.notice = started ? u.speechDownloading : navigator.onLine ? u.speechInstallFailed : u.speechNeedsNetOnce;
  } else if (status === 'downloading') app.notice = u.speechDownloading;
  else if (status === 'unsupported') app.notice = u.speechOldBrowser;
  else app.notice = u.speechNoPack(names[lang] || lang);
  app.noticeAction = ['unsupported', 'unavailable'].includes(status) ? { action: 'listen-online', label: u.speechOnlineOnce } : null;
  if (!app.noticeAction && app.autoListen) { app.autoListen = false; remember('bolkhata.autoListen', '0'); renderView(); }
  renderDock();
  return false;
}

let startingListen = false;
async function startListening({ auto = false } = {}) {
  const u = t();
  if (!hasRecognition()) { app.notice = u.noMic; renderDock(); return; }
  if (!window.isSecureContext) { app.notice = u.insecure; renderDock(); return; }
  if (startingListen || app.listening || app.status === 'speaking') return;
  // "Listen online" once tapped lasts until the app is closed; private listening stays the saved choice.
  const local = privateListening() && !app.onlineOnce;
  let hearIn = app.lang;
  if (local) {
    startingListen = true;
    try { hearIn = await localLang(app.lang); } finally { startingListen = false; }
    if (!hearIn) return;
  }
  if (!local && !navigator.onLine) { app.notice = u.network; renderDock(); return; }
  if (app.listening || app.status === 'speaking') return;
  stopSpeaking();
  Object.assign(app, { notice: '', noticeAction: null, heard: '' });
  app.status = 'listening';
  renderDock();
  let handled = false;
  if (app.autoListen) { startLive(hearIn, local); return; }
  try {
    app.listening = listen(hearIn, {
      onInterim: (partial) => { app.heard = partial; renderDock(); },
      onResult: (guesses) => {
        handled = true;
        app.listening = null;
        handleUtterance(pickBest(guesses), { voice: true });
      },
      onError: (code) => {
        app.listening = null;
        app.status = 'idle';
        const quiet = code === 'no-speech' || code === 'aborted';
        if (code === 'not-allowed' || code === 'service-not-allowed') { app.notice = u.micBlocked; app.autoListen = false; }
        else if (code === 'audio-capture') app.notice = u.micBusy;
        else if (code === 'network') app.notice = u.network;
        else if (code === 'language-not-supported') { app.notice = u.speechNoLocal; app.noticeAction = { action: 'listen-online', label: u.speechOnlineOnce }; app.autoListen = false; }
        else if (code === 'no-speech' && !app.autoListen) app.notice = u.noSpeech;
        // Hands-free keeps going after silence; it stops after many errors in a row.
        const now = Date.now();
        errorStreak = [...errorStreak.filter((x) => now - x < 30000), now];
        if (!quiet && errorStreak.length > 5) { app.autoListen = false; app.notice = u.autoStopped; }
        renderDock();
        if (quiet) autoResume();
      },
      onEnd: () => {
        app.listening = null;
        if (!handled && app.status === 'listening') { app.status = 'idle'; renderDock(); autoResume(); }
      },
    }, { local });
  } catch (err) {
    console.error(err);
    app.status = 'idle';
    app.notice = String(err.message) === 'local-unsupported' ? u.speechNoLocal : u.error;
    if (String(err.message) === 'local-unsupported') app.noticeAction = { action: 'listen-online', label: u.speechOnlineOnce };
    renderDock();
  }
}

// Hands-free: one listening session that runs across sentences and other people's talk.
const ear = createEar();
const queue = [];
function startLive(lang, local) {
  const u = t();
  try {
    app.listening = listenLive(lang, {
      onInterim: (partial) => { app.heard = partial; renderDock(); },
      onSegment: (guesses) => {
        const heard = pickBest(guesses);
        const v = ear.hear(heard, app.state, { pending: app.pending, strict: app.strictWake, lastSaid: app.lastSaid });
        if (v.accept) {
          app.ignored = '';
          if (app.status === 'thinking' || app.status === 'speaking') { if (queue.length < 3) queue.push(v.text); return; }
          handleUtterance(v.text, { voice: true });
          return;
        }
        // Dropped here, on the phone: not answered, not saved, not sent.
        app.heard = v.reason === 'held' ? heard : '';
        app.ignored = v.reason === 'repeat' ? `${u.repeatHeard}: ${heard}` : v.reason === 'held' || v.reason === 'echo' ? '' : heard;
        renderDock();
        clearTimeout(app.ignoredTimer);
        app.ignoredTimer = setTimeout(() => { app.ignored = ''; renderDock(); }, 2500);
      },
      onError: (code) => {
        if (code === 'no-speech' || code === 'aborted') return; // silence: the session ends and starts again
        app.notice = code === 'not-allowed' || code === 'service-not-allowed' ? u.micBlocked : code === 'audio-capture' ? u.micBusy
          : code === 'network' ? u.network : code === 'language-not-supported' ? u.speechNoPack(app.lang) : u.error;
        if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'language-not-supported') app.autoListen = false;
        const now = Date.now();
        errorStreak = [...errorStreak.filter((x) => now - x < 30000), now];
        if (errorStreak.length > 5) { app.autoListen = false; app.notice = u.autoStopped; }
        renderDock();
      },
      onEnd: () => {
        app.listening = null;
        if (app.status === 'listening') app.status = 'idle';
        renderDock();
        autoResume();
      },
    }, { local });
  } catch (err) {
    console.error(err);
    app.listening = null;
    app.status = 'idle';
    app.notice = String(err.message) === 'local-unsupported' ? u.speechOldBrowser : u.error;
    renderDock();
  }
}
// Sentences heard while the app was answering the last one: taken in order.
function nextQueued() {
  if (queue.length && app.status === 'idle') handleUtterance(queue.shift(), { voice: true });
}

// Hands-free: listen again once the app is quiet and on screen.
function autoResume(delay = 350) {
  if (!app.autoListen) return;
  clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    if (queue.length) { nextQueued(); return; }
    if (app.autoListen && app.status === 'idle' && !app.listening && !document.hidden) startListening({ auto: true });
  }, delay);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) stopListening(); else autoResume(600); });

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
  const tapped = Boolean(app.pending.req.tapped);
  // The shop had to fix the card by hand before saving: the reader got something wrong.
  if (app.cardEdits?.size && app.pending.req.heard) noteMiss('card_fixed', { heard: app.pending.req.heard, intent: app.pending.req.intent, fields: [...app.cardEdits] });
  app.cardEdits = null;
  let out;
  try {
    out = commit(app.state, app.pending, new Date());
  } catch {
    app.pending = refresh(app.state, app.pending);
    renderSheet();
    return;
  }
  stopListening();
  let reply = applyOutcome(out);
  if (tapped && out.saved?.reverses) { reply = UI[lang].removedThis; app.reply = reply; renderDock(); }
  app.openEntry = null;
  await sayAloud(reply, lang);
}

function onCancel() {
  if (app.pending?.req?.heard && !app.pending.req.tapped) noteMiss('cancelled', { heard: app.pending.req.heard, intent: app.pending.req.intent });
  app.cardEdits = null;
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
  const res = addCustomerWithOpening(app.state, {
    name: form.elements.name.value,
    area: form.elements.area.value,
    phone: form.elements.phone.value,
    oldUdhaar: form.elements.oldUdhaar?.value ?? '',
  }, { now: new Date() });
  if (!res) return;
  app.openCustomer = res.id;
  if (!res.existing) {
    app.state = res.state;
    persist();
  }
  render();
}

// ✎ on the Stock tab: a new price and/or a shelf count, saved when Save is tapped.
// The count is saved as an adjustment entry (never an edit), like a spoken count.
async function editItemFromForm(form) {
  const item = L.findItem(app.state, form.dataset.item);
  if (!item) return;
  const price = Math.round(parseFloat(form.elements.price.value) * 100);
  const countRaw = form.elements.count.value.trim();
  const counted = countRaw === '' ? null : Math.round(parseFloat(countRaw) * L.Q);
  const R = replies(app.lang);
  const said = [];
  let state = app.state;
  if (price > 0 && price !== item.price) {
    state = L.setItemPrice(state, item.id, price).state;
    said.push(R.priceSaved(itemName(item, app.lang), money(price), UNIT_LABEL[item.unit][app.lang]));
  }
  if (counted != null && Number.isFinite(counted) && counted >= 0) {
    const hadRecord = L.hasStockRecord(state, item.id);
    const draft = L.quoteStockCount(state, { itemId: item.id, counted });
    if (draft.q !== 0 || !hadRecord) {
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
    const order = [...Object.keys(t().tabs), 'settings'];
    let next = tab || go;
    if (next === 'settings' && app.view === 'settings') next = app.lastView || 'home'; // the gear also closes Settings
    if (next === 'settings') app.lastView = app.view;
    const dir = Math.sign(order.indexOf(next) - order.indexOf(app.view));
    if (!app.pending && !app.udhaarOffer) Object.assign(app, { reply: '', heard: '', notice: '' });
    app.openEntry = null;
    swap(() => {
      app.view = next;
      app.prefill = null;
      render();
      $('view').scrollTop = 0;
    }, dir);
  } else if (lang) {
    stopListening();
    app.langMode = lang;
    remember('bolkhata.langMode', lang);
    if (lang !== 'auto') app.lang = lang;
    remember('bolkhata.lang', app.lang);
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
  else if (action === 'reload') runUpdate();
  else if (action === 'check-update') { app.updateCheck = 'checking'; renderView(); checkForUpdate({ asked: true }); }
  else if (action === 'notes') setNotes(!notesOn()).then((on) => { if (on) notify(NOTE.test, t().noteOnTitle, t().noteOnBody).catch(() => {}); eveningNote(); renderView(); });
  else if (action === 'to-udhaar') putOnUdhaar(el.dataset.entry);
  else if (action === 'drive-connect') connectDrive();
  else if (action === 'drive-sync') syncNow({ interactive: true });
  else if (action === 'drive-off') disconnectDrive();
  else if (action === 'edit-entry') editEntry(el.dataset.entry);
  else if (action === 'upi-got') markUpiReceived(el.dataset.entry);
  else if (action === 'offer-yes') answerArrivalOffer(true);
  else if (action === 'offer-no') answerArrivalOffer(false);
  else if (action === 'how-paid') setHowPaidTap(el.dataset.entry, el.dataset.mode);
  else if (action === 'shop-save') { const f = el.closest('.set-card'); remember('bolkhata.shopName', f.querySelector('[name=shopName]').value.trim()); remember('bolkhata.upiId', f.querySelector('[name=upiId]').value.trim()); app.reply = t().savedShop; renderView(); renderDock(); }
  // "This time" means this time: private listening stays on, so the next tap is private again.
  else if (action === 'listen-online') { app.onlineOnce = true; Object.assign(app, { notice: '', noticeAction: null }); startListening(); }
  else if (action === 'offline-only') { remember('bolkhata.offlineOnly', offlineOnly() ? '0' : '1'); renderView(); }
  else if (action === 'private-listen') { setPrivateListening(!privateListening()); app.onlineOnce = false; app.speech = {}; stopListening(); if (app.autoListen) autoResume(); renderView(); }
  else if (action === 'speech-install') installSpeech(el.dataset.lang).then((ok) => { app.speech[el.dataset.lang] = ok ? 'downloading' : app.speech[el.dataset.lang]; renderView(); });
  else if (action === 'auto-listen') { app.autoListen = !app.autoListen; remember('bolkhata.autoListen', app.autoListen ? '1' : '0'); if (app.autoListen) autoResume(); else stopListening(); renderView(); renderDock(); }
  else if (action === 'strict-wake') { app.strictWake = !app.strictWake; remember('bolkhata.strictWake', app.strictWake ? '1' : '0'); renderView(); }
  else if (action === 'pay-how') (app.cardEdits ||= new Set()).add('via'), editCard((req) => { const v = el.dataset.via; req.via = v === 'cash' ? null : v; if (v !== 'upi') req.upiPaid = null; });
  else if (action === 'voice-rate') { setVoiceRate(Number(el.dataset.rate)); renderView(); }
  else if (action === 'voice-test') { stopListening(); stopSpeaking(); speak(t().voiceSample, app.lang); }
  else if (action === 'add-discount') editCard((req) => { req.discount = req.discount ?? 0; });
  else if (action === 'refund-udhaar') editCard((req) => { req.refund = 'udhaar'; });
  else if (action === 'refund-cash') editCard((req) => { req.refund = 'cash'; });
  else if (action === 'remove-entry') removeEntry(el.dataset.entry);
  else if (action === 'tour') { app.view = 'home'; render(); startPhoneTour(); }
  else if (action === 'setup-again') { stopListening(); app.pending = null; app.onboard = newOnboardState(); setOnboardStep(OB.START); }
  else if (action === 'import-pick') { $('excelFileInput')?.click(); }
  else if (action === 'import-template') { event.preventDefault(); downloadImportTemplate(); }
  else if (action === 'import-confirm') { confirmExcelImport(); }
  else if (action === 'import-cancel') { app.importPreview = null; renderView(); }
  else if (action === 'ob-skip' || action === 'ob-finish') {
    if (isUntouchedSample(app.state)) remember(DEMO_SHOP, '1'); // skipped on the sample shop: it is the demo
    closeOnboard();
  }
  else if (action === 'ob-speak') { speakOnboard(); }
  else if (action === 'ob-back') {
    let step = (app.onboard?.step ?? 1) - 1;
    if (step === OB.DRIVE && !driveAvailable()) step = OB.SHOP;
    setOnboardStep(Math.max(step, OB.START));
  }
  else if (action === 'ob-next') { setOnboardStep(Math.min((app.onboard?.step ?? 0) + 1, SETUP_LAST)); }
  else if (action === 'ob-drive') { connectDriveInSetup(); }
  else if (action === 'ob-own') {
    // Leaving the demo shop clears only demo entries, so it needs no warning.
    const inDemo = recall(DEMO_SHOP) === '1';
    const hasOwnData = !inDemo && !isUntouchedSample(app.state) && (app.state.items.length || app.state.customers.length || app.state.entries.length);
    if (!hasOwnData || window.confirm(t().emptyConfirm)) {
      if ((hasOwnData || inDemo) && app.drive.linked) disconnectDrive();
      stopTour();
      forget(DEMO_SHOP);
      app.state = L.emptyState();
      persist();
      Object.assign(app, { pending: null, reply: '', heard: '', notice: '' });
      app.onboard = { ...newOnboardState(), langPicked: app.onboard?.langPicked };
      setOnboardStep(app.onboard?.langPicked ? OB.SHOP : OB.LANG);
    }
  }
  else if (action === 'ob-demo') { remember(DEMO_SHOP, '1'); closeOnboard(); startPhoneTour(); }
  else if (action === 'ob-lang') {
    const code = el.dataset.obLang;
    if (LANGS.includes(code)) {
      stopListening();
      app.langMode = code;
      app.lang = code;
      remember('bolkhata.langMode', code);
      remember('bolkhata.lang', code);
      if (app.onboard && app.onboard.step === OB.START) app.onboard.langPicked = true;
      render();
      speakOnboard();
    }
  }
  else if (action === 'ob-way-excel') {
    app.onboard.paused = true;
    app.view = 'stock';
    app.importDone = '';
    stopSpeaking();
    render();
    $('excelFileInput')?.click();
  }
  else if (action === 'ob-way-form') {
    app.onboard.paused = true;
    app.openAddItem = true;
    app.view = 'stock';
    stopSpeaking();
    render();
    $('addItem')?.elements.name.focus();
  }
  else if (action === 'ob-voice-stock') {
    app.onboard.voiceTry = true;
    stopSpeaking();
    render();
    startListening();
  }
  else if (action === 'ob-resume') { setOnboardStep(app.state.items.length ? OB.UDHAAR : OB.ITEMS); }
  else if (action === 'ob-udhaar-add') {
    app.onboard.udhaarRows.push({ name: '', amount: '' });
    renderView();
    const inputs = document.querySelectorAll('#obUdhaarForm [data-ob-field="name"]');
    inputs[inputs.length - 1]?.focus();
  }
  else if (action === 'ob-udhaar-del') {
    const idx = Number(el.dataset.obRow);
    if (app.onboard.udhaarRows.length > 1) app.onboard.udhaarRows.splice(idx, 1);
    renderView();
  }
  else if (action === 'ob-reply') {
    const mode = el.dataset.mode === 'silent' ? 'silent' : 'voice';
    app.replyMode = mode;
    remember('bolkhata.replyMode', mode);
    if (mode === 'voice') { app.muted = false; remember('bolkhata.muted', '0'); }
    else stopSpeaking();
    render();
  }
  else if (action === 'ob-try-sale') {
    stopSpeaking();
    handleUtterance(firstSaleExample(app.state, app.lang, app.onboard?.firstCustomerId), { voice: false, follow: false });
  }
  else if (action === 'copy-link') {
    navigator.clipboard?.writeText(el.dataset.url).then(() => {
      app.copied = true;
      renderView();
      setTimeout(() => { app.copied = false; if (app.view === 'settings') renderView(); }, 2000);
    }).catch(() => window.prompt('', el.dataset.url));
  } else if (action === 'ai-first') {
    app.aiFirst = !app.aiFirst;
    remember('bolkhata.aiFirst', app.aiFirst ? '1' : '0');
    renderView();
  }
  else if (action === 'reply-mode') {
    app.replyMode = el.dataset.mode;
    if (app.replyMode === 'voice' && app.muted) { app.muted = false; remember('bolkhata.muted', '0'); }
    remember('bolkhata.replyMode', app.replyMode);
    if (app.replyMode !== 'voice') stopSpeaking();
    renderHeader();
    renderView();
  } else if (action === 'open-inbox') { app.view = 'inbox'; render(); }
  else if (action === 'open-alerts') { app.alertBar = null; app.dashPeriod = 'day'; app.view = 'today'; render(); }
  else if (action === 'dash-period') { app.dashPeriod = el.dataset.period; app.dashPick = null; renderView(); }
  else if (action === 'dash-pick') { app.dashPick = el.dataset.key; renderView(); }
  else if (action === 'alert-ok') { app.nightly = clearAlert(app.nightly, el.dataset.id); keepNightly(); app.alertBar = null; renderView(); }
  else if (action === 'inbox-read') readInbox();
  else if (action === 'inbox-clear') { app.inbox = []; saveInbox(); renderHeader(); renderView(); }
  else if (action === 'inbox-edit') { app.view = 'home'; editEntry(el.dataset.entry); render(); }
  else if (action === 'toggle-sound') {
    app.muted = !app.muted;
    remember('bolkhata.muted', app.muted ? '1' : '0');
    if (app.muted) stopSpeaking();
    renderHeader();
    if (app.view === 'settings') renderView();
  } else if (action === 'install' && installOffer) {
    const offer = installOffer;
    installOffer = null;
    offer.prompt().finally(render);
  }
  else if (action === 'demo-soundbox') demoSoundbox();
  else if (action === 'demo-bank') runBankCheck($('demoSms')?.value || '');
  else if (action === 'paid-all') editCard((req) => { req.paidMode = 'all'; });
  else if (action === 'paid-none') editCard((req) => { Object.assign(req, { paidMode: 'none', paid: 0 }); });
  else if (action === 'empty') {
    if (window.confirm(t().emptyConfirm)) {
      forget(DEMO_SHOP);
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
      remember(DEMO_SHOP, '1');
      persist();
      Object.assign(app, { pending: null, reply: '', heard: '', notice: '' });
      render();
    }
  }
});

// ---------- the guided demo ("डेमो देखें") ----------
// Walks a viewer through the real app: the day's money, speaking a sale, the read-back card,
// a UPI payment arriving, fixing a line, Settings. Taps still reach the app underneath.
const TOUR_TEXT = {
  hi: {
    labels: { next: 'आगे', done: 'समाप्त', skip: 'छोड़ें', of: (a, b) => `${a} / ${b}` },
    day: 'यह आज का हिसाब है: कितना बिका, और UPI का पैसा सच में आया (✔) या अभी अटका है (⏳)।',
    mic: 'माइक दबाकर बोलिए, जैसे "सुनीता ने 2 किलो चावल लिया UPI से"। या नीचे वाला बटन दबाइए, ऐप वही वाक्य ले लेगा।',
    sayIt: 'यह वाक्य भेजो',
    card: 'ऐप ने जो समझा, वो पढ़कर सुनाता है। "हाँ" बोलिए या "सही है, लिखो" दबाइए। कुछ गलत हो तो यहीं बदल दीजिए।',
    saved: 'एंट्री लिख गई। UPI ⏳ का मतलब: पैसा अभी आया नहीं दिखा।',
    pay: 'अब ग्राहक ने UPI से पैसे भेजे। साउंडबॉक्स या पेमेंट-ऐप का संदेश ऐप खुद पढ़ता है और मिलान करता है।',
    payIt: 'पैसा आने का संदेश भेजो',
    tick: 'मिल गया: UPI ✔। ऐसे हर UPI का सच दिखता है, और जो नहीं आया वो उधार में डाल सकते हैं।',
    fix: 'किसी भी एंट्री को दबाइए: बोला गया वाक्य दिखेगा, और "बदलें" या "हटाएँ"।',
    gear: 'सेटिंग्स: Google Drive से जोड़िए, ताकि फ़ोन खोने पर भी खाता सुरक्षित रहे और लैपटॉप पर पूरा खाता दिखे।',
    tabs: 'ग्राहक: किसका कितना बाकी, WhatsApp पर याद दिलाएँ। सामान: स्टॉक और दाम। आज: दिन का पूरा हिसाब।',
  },
  mr: {
    labels: { next: 'पुढे', done: 'संपले', skip: 'सोडा', of: (a, b) => `${a} / ${b}` },
    day: 'हा आजचा हिशोब: किती विकले, आणि UPI चे पैसे खरोखर आले (✔) की अडकले (⏳).',
    mic: 'माइक दाबून बोला, जसे "सुनीताने 2 किलो तांदूळ घेतले UPI ने". किंवा खालचे बटण दाबा, ॲप तेच वाक्य घेईल.',
    sayIt: 'हे वाक्य पाठवा',
    card: 'ॲपने जे समजले ते वाचून दाखवते. "हो" बोला किंवा "बरोबर, लिहा" दाबा. काही चुकले तर इथेच बदला.',
    saved: 'नोंद लिहिली. UPI ⏳ म्हणजे: पैसे अजून आलेले दिसले नाहीत.',
    pay: 'आता ग्राहकाने UPI ने पैसे पाठवले. साउंडबॉक्स किंवा पेमेंट-ॲपचा संदेश ॲप स्वतः वाचते आणि जुळवते.',
    payIt: 'पैसे आल्याचा संदेश पाठवा',
    tick: 'मिळाले: UPI ✔. असे प्रत्येक UPI चे सत्य दिसते, आणि न आलेले उधारीत टाकता येते.',
    fix: 'कोणत्याही नोंदीवर दाबा: बोललेले वाक्य दिसेल, आणि "बदला" किंवा "काढा".',
    gear: 'सेटिंग्ज: Google Drive ला जोडा, म्हणजे फोन हरवला तरी खाते सुरक्षित राहील आणि लॅपटॉपवर पूर्ण खाते दिसेल.',
    tabs: 'ग्राहक: कोणाचे किती बाकी, WhatsApp वर आठवण. माल: स्टॉक आणि किंमत. आज: दिवसाचा पूर्ण हिशोब.',
  },
  en: {
    labels: { next: 'Next', done: 'Done', skip: 'Skip', of: (a, b) => `${a} / ${b}` },
    day: "Today's hisaab: what was sold, and whether UPI money really arrived (✔) or is still pending (⏳).",
    mic: 'Tap the mic and speak, like "Sunita took 2 kg rice, paid by UPI". Or press the button below and the app takes that sentence.',
    sayIt: 'Send this sentence',
    card: 'The app reads back what it understood. Say "haan" or tap "Correct, save". If something is wrong, change it right here.',
    saved: 'Saved. UPI ⏳ means the money has not been seen yet.',
    pay: 'Now the customer pays by UPI. The app reads the soundbox or payment-app message itself and matches it.',
    payIt: 'Send the payment message',
    tick: 'Matched: UPI ✔. Every UPI shows its truth, and what never came can go on udhaar.',
    fix: 'Tap any entry: you see the sentence that was said, and "Change" or "Remove".',
    gear: 'Settings: connect Google Drive so the khata is safe even if the phone is lost, and the laptop shows the full khata.',
    tabs: 'Customers: who owes what, WhatsApp reminders. Stock: items and prices. Today: the whole day.',
  },
};
const TOUR_SENTENCE = { hi: 'Sunita ne 2 kilo chawal liya UPI se', mr: 'Sunita ne 2 kilo tandul ghetla UPI ne', en: 'Sunita took 2 kg rice paid by UPI' };

// The newest UPI sale whose money has not been seen yet: the one the demo pays for.
function waitingUpiSale() {
  const truth = reconcile(app.state);
  return [...app.state.entries].reverse().find((e) => truth.rows.get(e.id)?.status === 'waiting');
}

function phoneTour() {
  const x = TOUR_TEXT[app.lang] || TOUR_TEXT.hi;
  let paid = false;
  const home = () => { if (app.view !== 'home') { app.view = 'home'; render(); } };
  return [{
    target: '.hisaab', text: x.day, before: home,
  }, {
    target: '#mic', text: x.mic,
    action: { label: x.sayIt, run: () => handleUtterance(TOUR_SENTENCE[app.lang] || TOUR_SENTENCE.hi, { voice: false, follow: false }) },
    waitFor: () => app.pending?.kind === 'confirm',
  }, {
    target: '#sheet', text: x.card, waitFor: () => !app.pending, top: true,
  }, {
    target: '.khata-card .entry', text: x.saved, before: home,
  }, {
    target: '.hisaab', text: x.pay,
    action: {
      label: x.payIt,
      run: () => {
        const sale = waitingUpiSale();
        if (!sale) return;
        const name = sale.customerId ? L.findCustomer(app.state, sale.customerId)?.name : '';
        paid = window.BolKhata.onPaymentText(JSON.stringify({ source: 'notification', pkg: 'com.phonepe.app', title: 'Payment received',
          text: `${name || 'Customer'} paid you ₹${sale.paid / 100}`, at: new Date().toISOString() }));
      },
    },
    waitFor: () => paid,
  }, {
    target: '.hisaab', text: x.tick,
  }, {
    target: '.khata-card .entry[data-open-entry]', text: x.fix,
  }, {
    target: '#settingsBtn', text: x.gear,
  }, {
    target: '#tabs', text: x.tabs,
  }];
}
const startPhoneTour = () => startTour(phoneTour(), {
  labels: (TOUR_TEXT[app.lang] || TOUR_TEXT.hi).labels,
  onEnd: () => { if (recall(DEMO_SHOP) === '1') demoEnded(); },
});

// The demo tour closed on the demo shop: go Home, where the bar offers the shopkeeper's own shop, and say so.
function demoEnded() {
  app.view = 'home';
  app.heard = '';
  app.reply = t().ob.demoDone;
  render();
  $('view').scrollTop = 0;
  sayAloud(app.reply, app.lang);
}

// Tap a ledger line to open it (what was said, change, remove); tap again to close.
document.addEventListener('click', (event) => {
  if (event.target.closest('button, a, input, select, summary')) return;
  const row = event.target.closest('[data-open-entry]');
  if (!row) return;
  app.openEntry = app.openEntry === row.dataset.openEntry ? null : row.dataset.openEntry;
  renderView();
});
document.addEventListener('keydown', (event) => {
  const row = event.target.closest?.('[data-open-entry]');
  if (row && (event.key === 'Enter' || event.key === ' ') && event.target === row) { event.preventDefault(); row.click(); }
});

// Cash / UPI / udhaar for a sale nobody said how it was paid. Udhaar needs a name: without one
// on the sale, the card opens so the shopkeeper can pick the customer.
function setHowPaidTap(id, mode) {
  const e = L.findEntry(app.state, id);
  if (!e) return;
  if (mode === 'udhaar' && !e.customerId) {
    editEntry(id);
    if (app.pending) { app.pending.req.paidMode = 'none'; app.pending.req.paid = 0; app.pending.req.via = null; app.pending = refresh(app.state, app.pending); render(); }
    return;
  }
  try {
    app.state = L.setHowPaid(app.state, id, mode, { customerId: e.customerId, now: new Date() }).state;
    persist();
    app.openEntry = null;
    render();
  } catch (err) {
    console.error(err);
  }
}

// The owner says the UPI money did come (seen in the bank app): record it as an arrival
// the owner reported, matched to this customer, so the line turns ✔.
async function markUpiReceived(id) {
  const e = L.findEntry(app.state, id);
  if (!e) return;
  const amount = e.upiPaid ?? (e.type === 'sale' ? e.paid : e.amount);
  const payer = e.customerId ? L.findCustomer(app.state, e.customerId)?.name || null : null;
  app.openEntry = null;
  // Matching looks for money within minutes of the sale, so the owner's word is filed at the sale's time.
  await announceArrival({ amount, source: 'voice', payer }, { now: new Date(new Date(e.at).getTime() + 1000) });
}
// Voices arrive a moment after the page loads: refresh the picker when they do.
if (canSpeak()) window.speechSynthesis.addEventListener?.('voiceschanged', () => { if (app.view === 'settings') renderView(); });
document.addEventListener('change', (event) => {
  if (event.target.dataset.setting !== 'voice') return;
  setVoiceChoice(app.lang, event.target.value);
  stopSpeaking();
  speak(t().voiceSample, app.lang);
});

// Change a saved line: the same card as a new entry, filled in; saving replaces the old one.
function editEntry(id) {
  const e = L.findEntry(app.state, id);
  if (!e) return;
  const customer = e.customerId ? { status: 'matched', id: e.customerId } : null;
  let req;
  if (e.type === 'sale') {
    req = { intent: 'sale', customer, lines: e.lines.map((l) => ({ itemId: l.itemId, spoken: '', q: l.q, amount: null })),
      paidMode: e.udhaar === 0 ? 'all' : e.paid === 0 ? 'none' : 'amount', paid: e.paid, via: e.via, discount: e.discount ?? null, upiPaid: e.upiPaid ?? null };
  } else if (e.type === 'return') req = { intent: 'return', customer, lines: e.lines.map((l) => ({ itemId: l.itemId, spoken: '', q: l.q, amount: null })), amount: e.amount, refund: e.refund };
  else if (e.type === 'payment') req = { intent: 'payment', customer, amount: e.amount, lines: [], via: e.via };
  else if (e.type === 'opening_balance') req = { intent: 'udhaar_add', customer, amount: e.amount, lines: [] };
  else if (e.type === 'stock_in') req = { intent: 'stock_in', customer: null, lines: e.lines.map((l) => ({ itemId: l.itemId, spoken: '', q: l.q, amount: null })), cost: e.cost, supplier: e.supplier, expiry: e.expiry };
  else return;
  Object.assign(req, { lang: app.lang, heard: e.heard || '', correctionOf: e.id, missing: [] });
  stopListening();
  app.pending = refresh(app.state, { kind: 'confirm', req, draft: null, questions: 0 });
  Object.assign(app, { reply: '', heard: '', notice: '' });
  render();
}

function removeEntry(id) {
  const e = L.findEntry(app.state, id);
  if (!e) return;
  stopListening();
  app.pending = { kind: 'confirm', req: { intent: 'remove', entryId: id, lang: app.lang, heard: '', lines: [], tapped: true }, draft: null, questions: 0 };
  Object.assign(app, { reply: t().removeThis(summarise(app.state, e, app.lang)), heard: '', notice: '' });
  render();
}

$('mic').addEventListener('click', () => {
  if (app.listening && app.autoListen) {
    app.autoListen = false;
    remember('bolkhata.autoListen', '0');
    stopListening();
    if (app.view === 'settings') renderView();
    renderDock();
    return;
  }
  if (app.listening) {
    app.listening.stop();
    return;
  }
  startListening();
});
// The Android app downloads the on-device language on first open, so it is ready by the first sentence.
if (isNative() && privateListening()) for (const l of new Set(['hi', app.lang])) speechStatus(l).then((st) => { app.speech[l] = st; if (st === 'downloadable') installSpeech(l); });
if (app.autoListen) autoResume(1200);
// The Android app itself changed (not just its screens): offer the new APK once a day.
if (androidBrowser()) siteApkBuild().then((n) => { app.apkBuild = n; renderHeader(); if (app.view === 'settings') renderView(); });
if (isNative()) setTimeout(() => newerApk().then((n) => { if (n) { app.newApk = n; renderView(); } }), 4000);

$('install').addEventListener('click', () => {
  if (androidBrowser() && app.apkBuild) { location.href = APK_URL; return; } // the Android app (APK), from this site
  if (!installOffer) return;
  const offer = installOffer;
  installOffer = null;
  offer.prompt().finally(render);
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

function saveOnboardShop(form) {
  remember('bolkhata.shopName', form.elements.shopName.value.trim());
  remember('bolkhata.upiId', form.elements.upiId.value.trim());
  setOnboardStep(OB.DRIVE);
}

function saveOnboardUdhaar() {
  let state = app.state;
  let changed = false;
  const now = new Date();
  for (const row of app.onboard?.udhaarRows || []) {
    const res = addCustomerWithOpening(state, { name: row.name, oldUdhaar: row.amount }, { now });
    if (!res) continue;
    if (!app.onboard.firstCustomerId) app.onboard.firstCustomerId = res.id;
    if (!res.existing) {
      state = res.state;
      changed = true;
    }
  }
  if (changed) {
    app.state = state;
    persist();
  }
  if (app.onboard) app.onboard.udhaarRows = [{ name: '', amount: '' }];
  setOnboardStep(OB.REPLIES);
}

document.addEventListener('change', (event) => {
  if (event.target.id === 'excelFileInput') handleExcelFile(event.target);
});

document.addEventListener('input', (event) => {
  const { obRow, obField } = event.target.dataset || {};
  if (obRow !== undefined && obField && app.onboard?.udhaarRows[Number(obRow)]) {
    app.onboard.udhaarRows[Number(obRow)][obField] = event.target.value;
  }
});

document.addEventListener('submit', (event) => {
  const forms = { addItem, addCustomer: addCustomerFromForm, stockIn: stockInFromForm, editItem: editItemFromForm, obShopForm: saveOnboardShop, obUdhaarForm: saveOnboardUdhaar };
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
// Setup speaks only when the speaker button is tapped.
if (new URLSearchParams(location.search).has('tour')) setTimeout(startPhoneTour, 600);

// Install button. Android Chrome says when the app can be installed; we keep that
// offer and show our own 📲 button, because shopkeepers rarely open Chrome's menu.
// iPhone never offers this: there it is Share -> Add to Home Screen.
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installOffer = event;
  renderHeader();
  if (app.view === 'settings') renderView();
});
window.addEventListener('appinstalled', () => {
  installOffer = null;
  renderHeader();
  if (app.view === 'settings') renderView();
});

// Keep a copy of the app on the phone so it opens without internet (see sw.js).
// Service workers need https or localhost, so on a Wi-Fi address this is skipped.
// A shop keeps BolKhata open all day, so a fix on the live link would never load. When the
// app comes back to the screen, check the live version; if it is newer, show a bar to load
// it. Never reload by itself: that could drop an entry the shopkeeper is confirming.
// A new version on the live site: show the bar, and a phone notification once per version.
async function checkForUpdate({ asked = false } = {}) {
  if (app.updateReady || !navigator.onLine) {
    if (asked) { app.updateCheck = null; renderView(); }
    return;
  }
  try {
    const info = await newerVersion();
    if (info) {
      app.updateReady = true;
      app.updateInfo = info;
      if (recall('bolkhata.notifiedVersion') !== info.commit) {
        remember('bolkhata.notifiedVersion', info.commit);
        const u = t();
        notify(NOTE.update, u.updateNoteTitle, u.updateNoteBody).catch(() => {});
      }
    }
    app.updateCheck = info ? null : asked ? 'none' : null;
  } catch {
    app.updateCheck = null; // offline or slow: check again next time
  }
  renderView();
}

async function runUpdate() {
  try {
    if (await applyUpdate(app.updateInfo)) return;
    app.reply = t().updateNeedsApk; // this Android app has no updater yet: it needs a new APK
  } catch (err) {
    console.error(err);
    app.reply = t().updateFailed;
  }
  render();
}
startedOk();
setInterval(checkForUpdate, 30 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdate(); });
setTimeout(checkForUpdate, 15000);

// Ask Chrome not to clear the khata when the phone runs low on space. Chrome decides
// quietly (no popup); if it says no, the data is kept as before.
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Offline copy not set up:', err));
}

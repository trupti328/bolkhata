// The payments strip (pay/panel.js) against a stand-in page and a stand-in
// phone side, so its words, rows and buttons can be checked on the laptop.
// How it looks on a real screen is checked on the phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { websiteDir } from '../site.mjs';

const MIN = 60 * 1000;
let version = 0;

// The strip uses the app's own helpers (lib/format.js), so it runs from a copy
// of the website with pay/ inside, laid out as www is on the phone.
const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'bk-strip-'));
cpSync(websiteDir(), dir, { recursive: true });
cpSync(join(here, '..', 'native-web', 'pay'), join(dir, 'pay'), { recursive: true });
const site = pathToFileURL(dir).href;
test.after(() => rmSync(dir, { recursive: true, force: true }));

// A tiny page: the header, the app's type box, and whatever the strip adds.
function page() {
  const byId = new Map();
  const make = (tag) => {
    const el = {
      tagName: tag, id: '', className: '', hidden: false, innerHTML: '', value: '', dataset: {}, attrs: {}, listeners: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      after(other) { byId.set(other.id, other); },
    };
    return el;
  };
  const header = make('header');
  const input = make('input');
  const form = make('form');
  const submitted = [];
  form.requestSubmit = () => submitted.push(input.value);
  byId.set('typeInput', input);
  byId.set('typeForm', form);
  const bodyClasses = new Set();
  const document = {
    hidden: false,
    getElementById: (id) => byId.get(id) || null,
    querySelector: (sel) => (sel === 'header.top' ? header : null),
    createElement: make,
    addEventListener() {},
    body: { classList: { add: (c) => bodyClasses.add(c) } },
  };
  return { document, byId, input, submitted, bodyClasses };
}

// Loads a fresh copy of the strip with this khata, these alerts and this access state.
async function strip({ khata, alerts = [], enabled = true, lang = 'en', store = {} }) {
  const p = page();
  const data = { 'bolkhata.v1': JSON.stringify(khata), 'bolkhata.lang': lang, ...store };
  const calls = [];
  const plugin = {
    status: async () => ({ enabled }),
    list: async () => ({ alerts }),
    openSettings: async () => calls.push('settings'),
    testAlert: async (o) => calls.push(`test ${o.text}`),
    addListener: () => {},
  };
  Object.assign(globalThis, {
    window: globalThis,
    document: p.document,
    localStorage: { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); } },
    Capacitor: { isNativePlatform: () => true, registerPlugin: () => plugin },
    setInterval: () => 0,
  });
  version += 1;
  await import(`${site}/pay/panel.js?v=${version}`);
  await new Promise((r) => setTimeout(r, 20)); // status() and list() answer
  const el = p.byId.get('payPanel');
  const click = async (act, extra = {}) => {
    await el.listeners.click({ target: { closest: () => ({ dataset: { act, ...extra } }) } });
  };
  // What the screen shows: tags dropped, escapes read back the way the browser does.
  const entities = { '&#39;': "'", '&quot;': '"', '&lt;': '<', '&gt;': '>', '&amp;': '&' };
  const text = () => el.innerHTML.replace(/<[^>]+>/g, ' ').replace(/&#39;|&quot;|&lt;|&gt;|&amp;/g, (m) => entities[m]).replace(/\s+/g, ' ');
  return { el, text, click, calls, data, ...p };
}

// The strip shows today only, so the clock is held at midday: run just after
// midnight, an entry from 20 minutes ago would be yesterday's.
const RealDate = Date;
const midday = new RealDate();
midday.setHours(12, 0, 0, 0);
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [midday.getTime()])); }
  static now() { return midday.getTime(); }
};
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const customers = [{ id: 'c1', name: 'Sunita Deshmukh', nameLocal: 'सुनीता देशमुख' }];
const raw = (key, text, at) => ({ key, package: 'com.phonepe.app', app: 'PhonePe', title: 'Payment received', text, at });

test('access off: says so with a Turn on button that opens the phone\'s settings', async () => {
  const s = await strip({ khata: { customers, entries: [] }, enabled: false });
  assert.match(s.text(), /Payment alerts are off/);
  assert.ok(s.bodyClasses.has('has-pay'));
  await s.click('settings');
  assert.deepEqual(s.calls, ['settings']);
});

test('access on, nothing yet: says so, with a test button', async () => {
  const s = await strip({ khata: { customers, entries: [] }, lang: 'hi' });
  assert.match(s.text(), /पेमेंट अलर्ट चालू हैं/);
  await s.click('test');
  assert.deepEqual(s.calls, ['test ₹10 received from Test customer']);
});

test('a walk-in sale ticked off, a payment with no entry, and a UPI sale with no alert', async () => {
  const khata = { customers, entries: [
    { id: 'e1', type: 'sale', customerId: null, total: 9000, paid: 9000, udhaar: 0, at: iso(now - 3 * MIN) },
    { id: 'e2', type: 'sale', customerId: 'c1', total: 25000, paid: 25000, udhaar: 0, via: 'upi', at: iso(now - 20 * MIN) },
  ] };
  const alerts = [raw('a1', '₹90 received from RAJU', now - 2 * MIN), raw('a2', '₹120 received from SUNITA DESHMUKH', now - MIN)];
  const s = await strip({ khata, alerts });
  const t = s.text();
  assert.match(t, /UPI today: ✔ ₹90 · \? ₹120 · ✖ ₹250/);
  assert.match(t, /✔ ₹90 · PhonePe · .* → Sale \(no name\)/);
  assert.match(t, /\? ₹120 · PhonePe · .* · Sunita Deshmukh — Whose\?/);
  assert.match(t, /Add as Sunita Deshmukh's payment/);
  assert.match(t, /✖ ₹250 · Sunita Deshmukh · .* — UPI not received/);
  // what needs the shopkeeper comes first: not received, then whose?, then done
  const at = (s) => t.indexOf(s, t.indexOf('Test alert'));
  assert.ok(at('✖ ₹250') < at('? ₹120') && at('? ₹120') < at('✔ ₹90'), t);
});

test('"Add as Sunita\'s payment" types the sentence into the app\'s box and remembers the claim', async () => {
  const alerts = [raw('a2', '₹120 received from SUNITA DESHMUKH', now - 30 * MIN)];
  const s = await strip({ khata: { customers, entries: [] }, alerts, lang: 'hi' });
  // the app's own time words; the payer as the alert gave it, the khata's name on the button
  assert.match(s.text(), /PhonePe · सुबह 11:30 · Sunita Deshmukh — किसका\? सुनीता देशमुख का जमा करें/);
  await s.click('claim', { key: 'a2', cid: 'c1' });
  assert.deepEqual(s.submitted, ['सुनीता देशमुख ने 120 रुपये UPI से दिए']);
  assert.ok(JSON.parse(s.data['bolkhata.payClaims']).a2 > 0);
});

test('Hide removes an alert that wasn\'t shop money', async () => {
  const s = await strip({ khata: { customers, entries: [] }, alerts: [raw('a3', '₹500 received from MOM', now - MIN)] });
  assert.match(s.text(), /₹500/);
  await s.click('hide', { key: 'a3' });
  assert.doesNotMatch(s.text(), /₹500/);
});

test('more than three rows: the rest behind "more"', async () => {
  const alerts = [1, 2, 3, 4, 5].map((i) => raw(`k${i}`, `₹${i}0 received from X${i}`, now - i * MIN));
  const s = await strip({ khata: { customers, entries: [] }, alerts });
  assert.match(s.text(), /2 more/);
  await s.click('more');
  assert.match(s.text(), /Show less/);
  assert.match(s.text(), /₹50/);
});

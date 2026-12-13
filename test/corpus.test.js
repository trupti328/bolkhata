// The regression corpus: every sentence that ever failed (judge simulation 12 Dec, Neon's re-score,
// the mentors' off-script tries), run through the real engine. Each one must keep behaving.
//
// Entries live in test/corpus/sentences.json: { text, lang, source, expect, then? }
//   text    the first thing said; `then` is anything said after it (answers, corrections)
//   expect  one of
//     { save: { intent?, customer?, total?, paid?, udhaar?, amount?, entries?, bal?, stock?, prices? } }
//             a "haan" at the read-back saves exactly this money (rupees; stock in units).
//             bal = change in what each customer owes, every other customer must not move;
//             "*new*" stands for a customer who did not exist before.
//     { ask: true }          the engine asks or refuses politely, and saves nothing
//     { answer: intent }     a question answered from the books, nothing saved
//     { unsupported: reason }  said out loud ("profit", a return with no goods...), nothing saved
//   save may also check discount, upiPaid, tendered, change (rupees), refund, via and type (return, limit, shortage)
//   Any entry may also carry `out`, checked against what the engine gave back on the last turn before the "haan":
//     { say, action, customer, balance, days }   say = the exact words; action = the app action
//     (or null for none); customer = the person the action is about; balance (rupees) and days = the
//     reminder facts. `setup: { zero: [item keys] }` counts those items at 0 on the shelf first.
//
// Invariants for every sentence: never throws, never saves a 0 / NaN / infinite amount,
// never saves money that differs from what is expected; ask, answer and unsupported
// sentences leave the books untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { respond } from '../public/lib/dialog.js';
import { parseUtterance } from '../public/lib/parser.js';
import { buildSampleState } from '../public/lib/seed.js';
import { balanceOf, stockLevels, quoteStockCount, record, Q } from '../public/lib/ledger.js';

const NOW = new Date(2026, 11, 13, 15, 0, 0);
const corpus = JSON.parse(readFileSync(new URL('./corpus/sentences.json', import.meta.url), 'utf8'));
const DEVANAGARI = /[ऀ-ॿ]/;
const YES = { hi: 'haan', mr: 'हो', en: 'yes' };

function startingShop(entry) {
  let s = buildSampleState(NOW);
  for (const key of entry.setup?.zero || []) {
    const itemId = s.items.find((i) => i.key === key).id;
    s = record(s, quoteStockCount(s, { itemId, counted: 0 }), { now: new Date(NOW.getTime() - 3_600_000) }).state;
  }
  return s;
}

function run(entry) {
  const before = startingShop(entry);
  let state = before;
  let pending = null;
  const said = [];
  const outs = [];
  const first = parseUtterance(entry.text, before);
  const turns = [entry.text, ...(entry.then || [])];
  for (const line of turns) {
    const out = respond(state, pending, line, { now: NOW, lang: entry.lang, lock: true });
    assert.equal(typeof out.say, 'string', `no reply to "${line}"`);
    state = out.state;
    pending = out.pending;
    said.push(out.say);
    outs.push(out);
  }
  const intent = pending?.req?.intent || first.intent;
  const confirmed = pending?.kind === 'confirm';
  const stuck = pending && !confirmed; // still waiting for an answer: nothing can be saved
  if (confirmed) {
    const yes = DEVANAGARI.test(entry.text) && entry.lang !== 'en' ? (entry.lang === 'mr' ? 'हो' : 'हाँ') : YES[entry.lang];
    const out = respond(state, pending, yes, { now: NOW, lang: entry.lang, lock: true });
    state = out.state;
    pending = out.pending;
    said.push(out.say);
  }
  return { before, state, pending, said, outs, intent, stuck, first };
}

// What the engine gave back on the last turn before "haan", against the entry's `out`.
function assertOut(entry, r) {
  const want = entry.expect.out;
  const out = r.outs.at(-1);
  const label = entry.text;
  if (want.say != null) assert.equal(out.say, want.say, `${label}: what was said`);
  if ('action' in want) assert.equal(out.action ?? null, want.action, `${label}: action`);
  if (want.customer) {
    const id = out.customerId ?? out.remind?.customerId;
    assert.equal(r.state.customers.find((c) => c.id === id)?.name, want.customer, `${label}: the customer the action is about`);
  }
  if (want.balance != null) near(rupees(out.remind.balance), want.balance, `${label}: reminder balance`);
  if (want.days != null) assert.equal(out.remind.days, want.days, `${label}: reminder days`);
}

const rupees = (paise) => paise / 100;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.0005, `${msg}: got ${a}, expected ${b}`);

// Money on every entry that was written must be a real, positive number.
function assertSaneMoney(before, state, label) {
  for (const e of state.entries.slice(before.entries.length)) {
    for (const k of ['total', 'paid', 'udhaar', 'amount', 'advance', 'cost']) {
      if (e[k] == null) continue;
      assert.ok(Number.isFinite(e[k]) && e[k] >= 0, `${label}: ${e.type} ${k} is ${e[k]}`);
    }
    if (e.type === 'sale') assert.ok(e.total > 0, `${label}: sale with no total`);
    if (['payment', 'opening_balance', 'upi_in', 'return'].includes(e.type)) assert.ok(e.amount > 0, `${label}: ${e.type} of ${e.amount}`);
    for (const l of e.lines || []) {
      assert.ok(Number.isFinite(l.q) && l.q > 0, `${label}: line quantity ${l.q}`);
      if (l.amount != null) assert.ok(Number.isFinite(l.amount) && l.amount >= 0, `${label}: line amount ${l.amount}`);
    }
  }
}

function assertSaved(entry, r) {
  const { before, state } = r;
  const want = entry.expect.save;
  const added = state.entries.slice(before.entries.length);
  const label = entry.text;
  if (want.entries != null) assert.equal(added.length, want.entries, `${label}: entries written`);
  else assert.ok(added.length >= 1, `${label}: nothing was saved (said: ${r.said.at(-1)})`);
  const last = added.at(-1);
  if (want.intent) assert.equal(r.intent, want.intent, `${label}: intent`);
  if (want.customer && last) {
    const c = state.customers.find((x) => x.id === last.customerId);
    assert.ok(c && (c.name === want.customer || c.name.startsWith(want.customer)), `${label}: saved for ${c?.name}, expected ${want.customer}`);
  }
  for (const k of ['total', 'paid', 'udhaar', 'amount', 'discount', 'upiPaid', 'tendered', 'change']) {
    if (want[k] == null) continue;
    assert.ok(last, `${label}: no entry`);
    const got = k === 'udhaar' && last.udhaar == null ? last.total - last.paid : last[k] ?? 0;
    near(rupees(got), want[k], `${label}: ${k}`);
  }
  if (want.refund) assert.equal(last?.refund, want.refund, `${label}: refund`);
  if (want.type) assert.equal(last?.type, want.type, `${label}: entry type`);
  if (want.via) assert.equal(last?.via, want.via, `${label}: via`);
  if (want.bal) {
    for (const c of state.customers) {
      const was = before.customers.some((b) => b.id === c.id) ? balanceOf(before, c.id) : 0;
      const isNew = !before.customers.some((b) => b.id === c.id);
      const key = Object.keys(want.bal).find((n) => c.name === n || c.name.startsWith(n) || (n === '*new*' && isNew));
      near(rupees(balanceOf(state, c.id) - was), key ? want.bal[key] : 0, `${label}: balance change of ${c.name}`);
    }
  }
  if (want.prices) {
    for (const [key, price] of Object.entries(want.prices)) {
      near(rupees(state.items.find((i) => i.key === key).price), price, `${label}: price of ${key}`);
    }
  }
  if (want.stock) {
    const was = stockLevels(before);
    const now = stockLevels(state);
    for (const item of before.items) {
      near((now.get(item.id) - was.get(item.id)) / Q, want.stock[item.key] ?? 0, `${label}: stock of ${item.key}`);
    }
  }
}

function assertUntouched(entry, r) {
  const label = entry.text;
  assert.deepEqual(r.state.entries, r.before.entries, `${label}: the books changed (said: ${r.said.at(-1)})`);
  assert.equal(r.state.customers.length, r.before.customers.length, `${label}: a customer was added`);
  assert.equal(r.state.items.length, r.before.items.length, `${label}: an item was added`);
}

assert.ok(corpus.length > 100, 'the corpus went missing');

for (const [n, entry] of corpus.entries()) {
  test(`corpus #${n} [${entry.lang}] ${entry.text}  (${entry.source})`, () => {
    const r = run(entry);
    assertSaneMoney(r.before, r.state, entry.text);
    const ex = entry.expect;
    if (ex.out) assertOut(entry, r);
    if (ex.save) return assertSaved(entry, r);
    assertUntouched(entry, r);
    if (ex.answer) {
      assert.equal(r.first.intent, ex.answer, `${entry.text}: intent`);
      assert.ok(r.said[0] || ex.answer === 'bank_check', `${entry.text}: said nothing`);
      assert.notEqual(r.pending?.kind, 'confirm', `${entry.text}: a question must not leave a card`);
    } else if (ex.unsupported) {
      assert.equal(r.first.intent, 'unsupported', `${entry.text}: intent`);
      assert.equal(r.first.reason, ex.unsupported, `${entry.text}: reason`);
    } else {
      assert.ok(ex.ask, 'unknown expectation');
    }
  });
}

test('every Roman-script Hindi or Marathi sentence has a Devanagari twin', () => {
  const roman = corpus.filter((e) => e.lang !== 'en' && !DEVANAGARI.test(e.text) && /[a-z]{3}/i.test(e.text));
  const twins = new Set(corpus.filter((e) => DEVANAGARI.test(e.text)).map((e) => e.twinOf));
  const missing = roman.filter((e) => !twins.has(e.text) && !e.noTwin).map((e) => e.text);
  assert.deepEqual(missing, [], 'add a Devanagari form (twinOf) or set noTwin with a reason');
});

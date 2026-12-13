// How a sale was paid (cash, UPI, card), brand names with numbers, and who may call /api.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { respond } from '../public/lib/dialog.js';
import { buildSampleState } from '../public/lib/seed.js';
import { dayStats } from '../public/lib/ledger.js';
import { reconcile } from '../public/lib/reconcile.js';
import { tokenize } from '../public/lib/text.js';
import { findCommonItem } from '../public/lib/catalog.js';
import { allowedOrigin, cors } from '../api/_origin.js';

const NOW = new Date('2026-12-13T10:00:00+05:30');
function talk(lines, lang = 'hi') {
  let state = buildSampleState(NOW);
  let pending = null;
  const said = [];
  for (const x of [...lines, lang === 'mr' ? 'हो' : 'haan']) {
    const o = respond(state, pending, x, { now: NOW, lang });
    state = o.state ?? state;
    pending = o.pending ?? null;
    said.push(o.say);
  }
  return { state, said, last: state.entries.at(-1) };
}

test('"card se" saves a sale paid by card: counted as card, never chased like UPI', () => {
  for (const said of ['Sunita ne 2 kilo chawal liya card se', 'सुनीता ने 2 किलो चावल लिया कार्ड से']) {
    const t = talk([said]);
    assert.equal(t.last.type, 'sale', said);
    assert.equal(t.last.via, 'card', said);
    assert.equal(t.last.paid, t.last.total, said);
    assert.equal(reconcile(t.state).rows.has(t.last.id), false, 'card money is not waited for in the bank');
    const day = dayStats(t.state, NOW);
    assert.ok(day.card >= t.last.total, 'counted as card');
  }
});

test('a payment by card, and "card se" as the answer to "how much was paid?"', () => {
  const pay = talk(['Meena ne 50 card se diye']);
  assert.equal(pay.last.type, 'payment');
  assert.equal(pay.last.via, 'card');
  const answer = talk(['Sunita ne 2 kilo chawal liya', 'card se']);
  assert.equal(answer.last.via, 'card');
  assert.equal(answer.last.udhaar, 0);
});

test('brand names with a number or an app word are one item', () => {
  for (const [said, key] of [['5 Star', 'five_star'], ['फाइव स्टार', 'five_star'], ['All Out', 'all_out'], ['ऑल आउट', 'all_out'], ['7 Up', 'seven_up'], ['सेवन अप', 'seven_up']]) {
    assert.equal(findCommonItem(said)?.key, key, said);
  }
  assert.deepEqual(tokenize('ek 5 Star do').map((x) => x.raw), ['ek', 'fivestar', 'do']);
  assert.deepEqual(tokenize('5 kilo').map((x) => x.raw), ['5', 'kilo'], 'other numbers are untouched');
});

test('/api answers our own pages and the Android app, and nobody else', () => {
  const req = (origin, method = 'POST') => ({ method, headers: { origin, host: 'bolkhata.example.app' } });
  assert.equal(allowedOrigin(req('https://bolkhata.example.app')), 'https://bolkhata.example.app');
  assert.equal(allowedOrigin(req('https://localhost')), 'https://localhost');
  assert.equal(allowedOrigin(req('https://evil.example')), null);
  assert.equal(allowedOrigin({ headers: { host: 'x' } }), null);
  const headers = {};
  let status = 0;
  const res = { setHeader: (k, v) => { headers[k] = v; }, status: (s) => { status = s; return { end: () => {} }; } };
  assert.equal(cors(req('https://localhost', 'OPTIONS'), res), true);
  assert.equal(status, 204);
  assert.equal(headers['access-control-allow-origin'], 'https://localhost');
});

test('/api/log writes one line per missed sentence, and only for our pages', async () => {
  const { default: log } = await import('../api/log.js');
  const lines = [];
  const old = console.log;
  console.log = (x) => lines.push(x);
  try {
    let status = 0;
    const res = { setHeader() {}, status: (s) => { status = s; return { json: () => {}, end: () => {} }; } };
    log({ method: 'POST', headers: { origin: 'https://localhost', host: 'x.app' }, body: { kind: 'not_understood', heard: 'Sunita ne kuch liya', lang: 'hi' } }, res);
    assert.equal(status, 200);
    assert.match(lines[0], /^\[bolkhata-miss\] .*"heard":"Sunita ne kuch liya"/);
    log({ method: 'POST', headers: { origin: 'https://evil.example', host: 'x.app' }, body: { kind: 'x' } }, res);
    assert.equal(status, 403);
    assert.equal(lines.length, 1);
  } finally {
    console.log = old;
  }
});

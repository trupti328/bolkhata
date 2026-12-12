// Hindi grammar from the fourth set's leftovers: a noun's oblique form (आटा -> आटे before
// का), "X वाले" describing a person, a title between a supplier's name and "से", and रेट
// (how Hindi speech recognition writes "rate"). Each rule has guards, so it only fires
// where it should.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUtterance } from '../public/lib/parser.js';
import { buildSampleState } from '../public/lib/seed.js';
import { Q } from '../public/lib/ledger.js';

const NOW = new Date(2026, 10, 28, 15, 0, 0);
const state = buildSampleState(NOW);
const parse = (text) => parseUtterance(text, state, { now: NOW });
const keyOf = (id) => state.items.find((i) => i.id === id).key;

// ---------- oblique form ----------

test('आटे का रेट ... कर दीजिए is a new price for atta, not a customer called आटे', () => {
  const p = parse('आटे का रेट पचास रुपये किलो कर दीजिए');
  assert.equal(p.intent, 'set_price');
  assert.equal(keyOf(p.lines[0].itemId), 'atta');
  assert.equal(p.amount, 5000);
});

test('the oblique form also works for other items and as a question', () => {
  assert.equal(keyOf(parse('पोहे का भाव 60 कर दो').lines[0].itemId), 'poha');
  const egg = parse('अंडे का रेट');
  assert.equal(egg.intent, 'ask_price');
  assert.equal(keyOf(egg.lines[0].itemId), 'anda');
});

test('guard: आते (come) is not atta when no का/में/से follows', () => {
  const p = parse('वो रोज़ आते हैं');
  assert.ok(!(p.lines || []).some((l) => l.itemId && keyOf(l.itemId) === 'atta'));
});

// ---------- "X वाले" describes a person ----------

test('चावल वाले शर्मा जी से ... चावल आया is a delivery of 20 kg rice from Sharma ji', () => {
  const p = parse('चावल वाले शर्मा जी से बीस किलो चावल आया, एक हज़ार दो सौ रुपये');
  assert.equal(p.intent, 'stock_in');
  assert.equal(p.customer, null);
  assert.equal(p.lines.length, 1);
  assert.equal(keyOf(p.lines[0].itemId), 'chawal');
  assert.equal(p.lines[0].q, 20 * Q);
  assert.equal(p.cost, 120000);
  assert.match(p.supplier, /शर्मा जी|Sharma ji/i);
});

test('guard: "चीनी वाला पैकेट" keeps the sugar (a unit follows वाला)', () => {
  const p = parse('अनिल को एक किलो चीनी वाला पैकेट दिया');
  assert.ok(p.lines.some((l) => l.itemId && keyOf(l.itemId) === 'cheeni'));
});

// ---------- a title before "se" ----------

test('a title between the supplier and "se" is part of the name, not a customer', () => {
  const p = parse('Patil saab se 10 kilo cheeni aayi 400 rupaye');
  assert.equal(p.intent, 'stock_in');
  assert.equal(p.customer, null);
  assert.equal(keyOf(p.lines[0].itemId), 'cheeni');
});

test('guard: "Sunita ji se 200 aaye" is still Sunita paying', () => {
  const p = parse('सुनीता जी से 200 रुपये आए');
  assert.equal(p.intent, 'payment');
  assert.equal(p.customer?.status, 'matched');
});

// ---------- रेट ----------

test('रेट is a price word: a question and a change', () => {
  assert.equal(parse('चीनी का रेट क्या है').intent, 'ask_price');
  assert.equal(parse('आटा का रेट 50 कर दो').intent, 'set_price');
});

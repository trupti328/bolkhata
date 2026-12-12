// A fourth set of unseen sentences: everyday English words read as items ("some" as soap,
// "raise" as rice), "udhaar nahi, cash" and "no sugar" (a word ruled out), answers that
// carry both a quantity and money, and a fix inside an answer ("one fifty, no sorry, one
// twenty"). Each rule also has guards, so it only fires where it should.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { respond } from '../public/lib/dialog.js';
import { parseUtterance, parseAmountAnswer, paidWords } from '../public/lib/parser.js';
import { buildSampleState } from '../public/lib/seed.js';
import { Q } from '../public/lib/ledger.js';

const NOW = new Date(2026, 10, 28, 15, 0, 0);
const fresh = () => buildSampleState(NOW);

function talk(lines, lang = 'hi') {
  let state = fresh();
  let pending = null;
  let last;
  for (const line of lines) {
    last = respond(state, pending, line, { now: NOW, lang });
    state = last.state;
    pending = last.pending;
  }
  return last;
}
const rupees = (draft) => ({ total: draft.total / 100, paid: draft.paid / 100, udhaar: draft.udhaar / 100 });
const keyOf = (id) => fresh().items.find((i) => i.id === id).key;
const itemsOf = (p) => p.lines.map((l) => (l.itemId ? keyOf(l.itemId) : `new:${l.spoken}`));

// ---------- everyday English words are never items ----------

test('"paid some money": a payment, never soap', () => {
  const p = parseUtterance('Anil Shinde paid some money', fresh());
  assert.equal(p.intent, 'payment');
  assert.deepEqual(p.lines, []);
});

test('"bought some dal": only dal', () => {
  assert.deepEqual(itemsOf(parseUtterance('Sunil Patil bought some dal', fresh())), ['dal']);
});

test('"Raise the price of eggs to eight rupees": eggs, never rice', () => {
  const p = parseUtterance('Raise the price of eggs to eight rupees', fresh());
  assert.equal(p.intent, 'set_price');
  assert.equal(keyOf(p.lines[0].itemId), 'anda');
  assert.equal(p.amount, 800);
});

test('an item\'s own name still survives one wrong letter; its listed spellings match exactly', () => {
  assert.deepEqual(itemsOf(parseUtterance('two kilos of suger for Meena Joshi, cash', fresh())), ['cheeni']);
  assert.deepEqual(itemsOf(parseUtterance('Ramesh Gupta ko do sope diye, cash', fresh())), ['sabun']);
});

// ---------- a quantity said apart from its item ----------

test('"Give atta to Meena Joshi, five kilos, put it on udhaar": 5 kg of atta, all udhaar', () => {
  const t = talk(['Give atta to Meena Joshi, five kilos, put it on udhaar'], 'en');
  assert.equal(t.pending.kind, 'confirm');
  assert.deepEqual(t.pending.draft.lines.map((l) => [keyOf(l.itemId), l.q]), [['atta', 5 * Q]]);
  assert.equal(t.pending.draft.paid, 0);
});

test('"Meena ko atta diya, paanch kilo, udhaar": the same in Hinglish', () => {
  const p = parseUtterance('Meena ko atta diya, paanch kilo, udhaar', fresh());
  assert.deepEqual(p.lines.map((l) => [keyOf(l.itemId), l.q]), [['atta', 5 * Q]]);
});

test('guard: a new item named after the quantity stays a new item', () => {
  const p = parseUtterance('Meena ko atta diya aur do kilo kaju', fresh());
  assert.deepEqual(itemsOf(p), ['atta', 'new:kaju']);
  assert.equal(p.lines[0].q, null);
});

test('guard: a quantity in the wrong kind of unit is not given to the item', () => {
  const p = parseUtterance('Meena ko doodh diya, do kilo', fresh());
  assert.equal(p.lines.find((l) => l.itemId && keyOf(l.itemId) === 'doodh').q, null);
});

test('"Namak ke gine toh aath packet hi hain": a shelf count of 8 packets', () => {
  const p = parseUtterance('Namak ke gine toh aath packet hi hain, update kar do', fresh());
  assert.equal(p.intent, 'stock_count');
  assert.deepEqual(p.lines.map((l) => [keyOf(l.itemId), l.q]), [['namak', 8 * Q]]);
});

// ---------- a word ruled out ----------

test('"udhaar nahi, cash" is cash; "cash nahi, udhaar" is udhaar', () => {
  assert.equal(parseUtterance('Meena Joshi ko ek kilo cheeni diya, udhaar nahi, cash', fresh()).paidMode, 'all');
  assert.equal(parseUtterance('Meena Joshi ko ek kilo cheeni diya, cash nahi, udhaar', fresh()).paidMode, 'none');
});

test('Marathi and English: "उधार नाही, रोख", "not on credit, cash"', () => {
  assert.equal(parseUtterance('मीना जोशीला एक किलो साखर दिली, उधार नाही, रोख', fresh()).paidMode, 'all');
  assert.equal(parseUtterance('Meena Joshi took a kilo of sugar, not on credit, cash', fresh()).paidMode, 'all');
});

test('paidWords: a payment word followed by "nahi" does not count', () => {
  assert.deepEqual(paidWords('udhaar nahi, UPI se'), { mode: 'all', via: 'upi' });
  assert.deepEqual(paidWords('cash nahi'), { mode: null, via: null });
  assert.deepEqual(paidWords('nahi, cash'), { mode: 'all', via: null });
});

test('at the read-back, "nahi, cash nahi, udhaar" puts it on udhaar', () => {
  const t = talk(['Meena Joshi ko ek kilo cheeni diya, cash', 'nahi, cash nahi, udhaar']);
  assert.deepEqual(rupees(t.pending.draft), { total: 45, paid: 0, udhaar: 45 });
});

test('"No sugar today, ... two kilos of rice on credit": only rice', () => {
  const t = talk(['No sugar today, Sunita Deshmukh took two kilos of rice on credit'], 'en');
  assert.deepEqual(t.pending.draft.lines.map((l) => [keyOf(l.itemId), l.q]), [['chawal', 2 * Q]]);
  assert.equal(t.pending.draft.paid, 0);
});

test('"cheeni nahi, chawal": the item ruled out is dropped', () => {
  assert.deepEqual(itemsOf(parseUtterance('Meena ko cheeni nahi, do kilo chawal diya, cash', fresh())), ['chawal']);
});

test('guard: with nothing else named, "cheeni nahi hai kya" is still about sugar', () => {
  const p = parseUtterance('cheeni nahi hai kya', fresh());
  assert.equal(p.intent, 'ask_stock');
  assert.equal(keyOf(p.lines[0].itemId), 'cheeni');
});

// ---------- an answer with a quantity and money ----------

test('asked how much was paid: "nahi teen kilo, aur sau diye" is 3 kg and 100 paid', () => {
  const t = talk(['Anil ko do kilo cheeni diya', 'nahi teen kilo, aur sau diye']);
  assert.equal(t.pending.draft.lines[0].q, 3 * Q);
  assert.deepEqual(rupees(t.pending.draft), { total: 135, paid: 100, udhaar: 35 });
});

test('asked the quantity: "पौने दो किलो, सौ दिए बाकी उधार" is 1.75 kg and 100 paid', () => {
  const t = talk(['फरहान को पोहा दिया', 'पौने दो किलो, सौ दिए बाकी उधार']);
  assert.equal(t.pending.draft.lines[0].q, 1.75 * Q);
  assert.deepEqual(rupees(t.pending.draft), { total: 105, paid: 100, udhaar: 5 });
});

test('asked the quantity: "sava kilo, 75 mile" and "two kilos, ... paid a hundred and twenty"', () => {
  const a = talk(['Meena ko chawal diya', 'sava kilo, 75 mile']);
  assert.deepEqual(rupees(a.pending.draft), { total: 75, paid: 75, udhaar: 0 });
  const b = talk(['Sunil Patil bought some dal', 'two kilos, and he already paid a hundred and twenty'], 'en');
  assert.deepEqual(rupees(b.pending.draft), { total: 280, paid: 120, udhaar: 160 });
});

test('guard: a quantity alone still leaves "how much was paid?"', () => {
  const t = talk(['Meena ko chawal diya', 'teen kilo']);
  assert.equal(t.pending.kind, 'ask');
  assert.equal(t.pending.slot, 'paid');
});

// ---------- a fix inside an answer ----------

test('"one fifty, no sorry, one twenty, by UPI": 120 by UPI', () => {
  const t = talk(['Anil Shinde paid some money', 'one fifty, no sorry, one twenty, by UPI'], 'en');
  assert.equal(t.pending.draft.amount, 12000);
  assert.equal(t.pending.req.via, 'upi');
});

test('parseAmountAnswer: the amount after a fix word wins; otherwise the first', () => {
  assert.equal(parseAmountAnswer('sau, nahi, dedh sau'), 15000);
  assert.equal(parseAmountAnswer('one fifty, no sorry, one twenty'), 12000);
  assert.equal(parseAmountAnswer('do sau pachas'), 25000);
  assert.equal(parseAmountAnswer('sau aur pachas baad mein'), 10000);
});

// ---------- a lone number word next to "kul" or one word before "diye" ----------

test('"kul sattar, pachas abhi diye": total 70, 50 paid', () => {
  const t = talk(['Farhan ko ek kilo cheeni aur ek packet namak diya, kul sattar, pachas abhi diye']);
  assert.deepEqual(rupees(t.pending.draft), { total: 70, paid: 50, udhaar: 20 });
});

test('guard: "likh do" and "de do abhi" are still never a number', () => {
  assert.equal(parseUtterance('Sunita ka hisaab likh do', fresh()).amount, null);
  const p = parseUtterance('Meena ko ek kilo cheeni de do abhi, cash', fresh());
  assert.equal(p.lines[0].q, Q);
  assert.equal(p.paidMode, 'all');
});

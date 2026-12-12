// A third set of sentences the parser had never seen: change handed back, "sava kilo",
// details added in a second answer, names fixed mid-sentence, and a few smaller shapes.
// Plus guards, so each rule only fires where it should.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { respond } from '../public/lib/dialog.js';
import { parseUtterance } from '../public/lib/parser.js';
import { buildSampleState } from '../public/lib/seed.js';
import { Q, balanceOf } from '../public/lib/ledger.js';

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
const itemKey = (state, id) => state.items.find((i) => i.id === id).key;

// ---------- change handed back ----------

test('"500 diye, 240 wapas kiye": 260 was paid, nothing was returned', () => {
  const t = talk(['Vikas Pawar ne do kilo chawal aur ek kilo dal liya, 500 diye, 240 wapas kiye']);
  assert.deepEqual(rupees(t.pending.draft), { total: 260, paid: 260, udhaar: 0 });
});

test('"gave me a hundred, I returned fifty eight": 42 was paid', () => {
  const t = talk(['Anil Shinde took three Maggi, gave me a hundred, I returned fifty eight'], 'en');
  assert.equal(t.pending.draft.paid, 4200);
});

test('"पाँच सौ दिए, चार सौ दस वापस किए": 90 was paid', () => {
  const t = talk(['मीना जोशी ने दो ब्रेड लिए, पाँच सौ दिए, चार सौ दस वापस किए']);
  assert.deepEqual(rupees(t.pending.draft), { total: 90, paid: 90, udhaar: 0 });
});

test('"I gave back ten": a lone number word after "gave back" is change', () => {
  const p = parseUtterance('Sold two kilos of sugar to Meena, she gave me a hundred and I gave back ten', fresh());
  assert.equal(p.paid, 9000);
});

test('a payment with change: "500 diye, 100 wapas kiye" is 400', () => {
  const p = parseUtterance('Sunil ne 500 diye, 100 wapas kiye', fresh());
  assert.equal(p.intent, 'payment');
  assert.equal(p.amount, 40000);
});

test('goods taken back are recorded as a return; money alone given back is not', () => {
  assert.equal(parseUtterance('Sunita ne do kilo cheeni wapas kiya', fresh()).intent, 'return');
  // No goods named: nothing to put back in stock, so it is not recorded.
  assert.equal(parseUtterance('Sunita ka saman wapas aaya', fresh()).intent, 'unsupported');
  // Money given back with nothing paid in the sentence is a refund: not recorded either.
  assert.equal(parseUtterance('Sunita ko 200 wapas kiye', fresh()).intent, 'unsupported');
});

// ---------- sava / paune ----------

test('"sava kilo", "सवा किलो": one and a quarter', () => {
  for (const said of ['Ramesh Gupta ko sava kilo besan diya, udhaar', 'सुनील पाटील को सवा किलो चाय पत्ती दी, उधार']) {
    const p = parseUtterance(said, fresh());
    assert.equal(p.lines[0].q, 1.25 * Q, said);
  }
});

test('"paune kilo" is three quarters; "paune do kilo" is still 1.75', () => {
  assert.equal(parseUtterance('Meena ko paune kilo cheeni di, udhaar', fresh()).lines[0].q, 0.75 * Q);
  assert.equal(parseUtterance('Meena ko paune do kilo cheeni di, udhaar', fresh()).lines[0].q, 1.75 * Q);
});

test('Marathi "सव्वाशे" is 125, and "sava sau" still is', () => {
  assert.equal(parseUtterance('सुनीलने सव्वाशे रुपये दिले', fresh()).amount, 12500);
  assert.equal(parseUtterance('सवा सौ रुपये सुनीता ने दिए', fresh()).amount, 12500);
});

// ---------- details in a second answer ----------

test('"pachas diye aur ek namak bhi": the salt joins the sale', () => {
  const t = talk(['Imran ko do kilo atta diya', 'haan naya hai, pachas diye aur ek namak bhi']);
  assert.deepEqual(rupees(t.pending.draft), { total: 115, paid: 50, udhaar: 65 });
  assert.equal(t.pending.draft.lines.length, 2);
});

test('"नाही, दोन ब्रेड, उधार" when asked what was paid: two breads on udhaar, never ₹2 paid', () => {
  const t = talk(['अनिलला एक ब्रेड दिला', 'नाही, दोन ब्रेड, उधार'], 'mr');
  assert.equal(t.pending.draft.lines[0].q, 2 * Q);
  assert.deepEqual(rupees(t.pending.draft), { total: 90, paid: 0, udhaar: 90 });
});

// ---------- names fixed mid-sentence ----------

test('"Sunita Deshmukh, no wait, Meena Joshi": Meena, and "on her account" is udhaar', () => {
  const t = talk(['Umm so Sunita Deshmukh, no wait, Meena Joshi bought a litre of milk and a bread, put it on her account'], 'en');
  const meena = t.state.customers.find((c) => c.name === 'Meena Joshi');
  assert.equal(t.pending.draft.customerId, meena.id);
  assert.equal(t.pending.draft.paid, 0);
});

test('"Lakshmi ne, matlab Geeta ne": the new customer is Geeta', () => {
  const p = parseUtterance('Haan toh Lakshmi ne, matlab Geeta ne, ek bread aur do maggi liye, cash', fresh());
  assert.equal(p.customer.status, 'new');
  assert.equal(p.customer.name, 'Geeta');
});

test('"Sunita ne, nahi, Geeta ne": a new name said as a fix replaces a known customer', () => {
  const p = parseUtterance('Sunita ne, nahi, Geeta ne do kilo atta liya, udhaar', fresh());
  assert.deepEqual([p.customer.status, p.customer.name], ['new', 'Geeta']);
  // Without a fix word it is still two people.
  assert.equal(parseUtterance('Sunita ne nahi diye, Geeta ne do kilo atta liya', fresh()).customer.status, 'matched');
});

// ---------- new names ----------

test('Marathi "प्रकाशला दोन किलो पोहे": a new customer प्रकाश', () => {
  const p = parseUtterance('प्रकाशला दोन किलो पोहे दिले, एकशे वीस रुपये, पन्नास दिले', fresh());
  assert.equal(p.customer.status, 'new');
  assert.equal(p.customer.local, 'प्रकाश');
});

test('English "Give Prakash ...", "sold ... to Prakash": a new customer; "give him" is not one', () => {
  assert.equal(parseUtterance('Give Prakash two kilos of rice and a soap', fresh()).customer.name, 'Prakash');
  assert.equal(parseUtterance('Sold two soaps to Prakash', fresh()).customer.name, 'Prakash');
  assert.equal(parseUtterance('Give him a soap', fresh()).customer, null);
  assert.equal(parseUtterance('Gave back fifty', fresh()).customer, null);
});

test('"hundred rupees total" for two items: the bill said is the bill', () => {
  const t = talk(['Give Prakash two kilos of rice and a soap, hundred rupees total, he gave eighty'], 'en');
  assert.deepEqual(rupees(t.pending.draft), { total: 100, paid: 80, udhaar: 20 });
});

test('a bill said for the goods is dropped once the goods change', () => {
  const t = talk(['Sunil Patil ko ek kilo cheeni aur ek sabun diya, total 100, udhaar', 'nahi, do kilo cheeni'], 'hi');
  assert.notEqual(t.pending.draft.total, 10000);
});

// ---------- smaller shapes ----------

test('"from Patil Rice Mill": rice is part of the supplier name', () => {
  const p = parseUtterance('Ten kilos of rice came from Patil Rice Mill, six hundred rupees', fresh());
  assert.equal(p.intent, 'stock_in');
  assert.equal(p.lines.length, 1);
  assert.equal(p.lines[0].q, 10 * Q);
  assert.equal(p.supplier, 'Patil Rice Mill');
  assert.equal(p.cost, 60000);
});

test('"paid everything he owes": the whole balance', () => {
  const t = talk(['Suresh Jain paid everything he owes'], 'en');
  const id = t.pending.draft.customerId;
  assert.equal(t.pending.draft.amount, balanceOf(t.state, id));
});

test('"Cheeni ka rate pachaas kar do": a new price; "rate do" still asks it', () => {
  const p = parseUtterance('Cheeni ka rate pachaas kar do', fresh());
  assert.deepEqual([p.intent, p.amount], ['set_price', 5000]);
  assert.equal(parseUtterance('atta ka rate do', fresh()).intent, 'ask_price');
});

test('"chai patti sirf teen kilo hai, stock theek kar do": a shelf count of 3 kg', () => {
  const s = fresh();
  const p = parseUtterance('Shelf pe chai patti sirf teen kilo hai, stock theek kar do', s);
  assert.equal(p.intent, 'stock_count');
  assert.equal(itemKey(s, p.lines[0].itemId), 'chai');
  assert.equal(p.lines[0].q, 3 * Q);
});

test('English summary says "1 sale", not "1 sales"', () => {
  const t = talk(['How much did we sell yesterday'], 'en');
  assert.match(t.say, /\b1 sale\b/);
});

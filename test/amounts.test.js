// Which spoken amount is the price, the bill, the udhaar and the money paid.
// Sentences from an off-script test the parser had never seen, plus guards for the rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { respond } from '../public/lib/dialog.js';
import { parseUtterance, saysQuantity } from '../public/lib/parser.js';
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

test('"for 60 rupees cash": 60 is the price of the milk, and it was all paid', () => {
  const t = talk(['sold two packets of milk to Ramesh Gupta for 60 rupees cash'], 'en');
  assert.deepEqual(rupees(t.pending.draft), { total: 60, paid: 60, udhaar: 0 });
});

test('"total 85, she gave 50": the total is never the money paid', () => {
  const t = talk(['Sunita bought one packet of salt and one kg of poha, total 85, she gave 50'], 'en');
  assert.equal(t.pending.draft.paid, 5000);
});

test('"80 rupay udhaar likh do": 80 goes on udhaar, it is not paid', () => {
  const t = talk(['Ramesh Gupta ko 2 kilo atta diya, 80 rupay udhaar likh do']);
  assert.equal(t.pending.draft.udhaar, 8000);
});

test('"ek kilo dal do, udhaar": do is "give" after a counted item, not ₹2', () => {
  const t = talk(['Suresh ko paanch kilo atta aur ek kilo dal do, udhaar']);
  assert.equal(t.pending.draft.paid, 0);
  assert.equal(t.pending.draft.udhaar, t.pending.draft.total);
});

test('"200 rupaye, sau diye baaki udhaar": 200 is the price, 100 paid, 100 udhaar', () => {
  const t = talk(['Meena ko aadha kilo chai patti diya, 200 rupaye, sau diye baaki udhaar']);
  assert.deepEqual(rupees(t.pending.draft), { total: 200, paid: 100, udhaar: 100 });
});

test('two prices in one sentence go to the item said before each', () => {
  const t = talk(['Anil ko ek kilo cheeni 45 mein aur ek kilo dal 150 mein diya, sab udhaar']);
  assert.deepEqual(rupees(t.pending.draft), { total: 195, paid: 0, udhaar: 195 });
});

test('a bill with no items: what was not paid goes on udhaar, never a ₹200 advance', () => {
  const t = talk(['Vikas ne 500 ki bill par 200 UPI se diye baaki udhaar']);
  assert.equal(t.pending.draft.type, 'opening_balance');
  assert.equal(t.pending.draft.amount, 30000);
});

test('a bill paid in full, with no items, is not recorded as a payment', () => {
  const p = parseUtterance('Vikas ne 500 ki bill par 500 diye', fresh());
  assert.equal(p.intent, 'unsupported');
  assert.equal(p.reason, 'bill');
});

test('"nahi nahi, 3 kilo" when asked what was paid fixes the quantity, not ₹3 paid', () => {
  const t = talk(['Meena ko 2 kilo cheeni diya', 'nahi nahi, 3 kilo', '100']);
  assert.equal(t.pending.draft.lines[0].q, 3 * Q);
  assert.equal(t.pending.draft.paid, 10000);
});

test('saysQuantity: a number with a unit and no money word', () => {
  assert.equal(saysQuantity('nahi nahi, 3 kilo'), true);
  assert.equal(saysQuantity('300 rupaye'), false);
  assert.equal(saysQuantity('300 diye'), false);
  assert.equal(saysQuantity('teen sau'), false);
});

// Guards: the rules above must not change what already worked.
test('"do kilo" after a counted item is still two kilos', () => {
  const p = parseUtterance('Meena ko ek kilo dal do kilo cheeni', fresh());
  assert.deepEqual(p.lines.map((l) => l.q), [1 * Q, 2 * Q]);
});

test('"cheeni 45 mein" with no quantity: 45 is the price, not 45 kilo', () => {
  const p = parseUtterance('Sunita ko cheeni 45 mein diya, cash', fresh());
  assert.equal(p.lines[0].q, null);
  assert.equal(p.lines[0].amount, 4500);
  assert.equal(p.paidMode, 'all');
});

test('"120 rupaye abhi diye": a pay word one word later still marks the money paid', () => {
  const p = parseUtterance('Sunil ne 2 litre dudh liya, 120 rupaye abhi diye', fresh());
  assert.equal(p.paidMode, 'amount');
  assert.equal(p.paid, 12000);
});

test('"50 udhaar, baaki cash" still means 50 on udhaar and the rest paid', () => {
  const p = parseUtterance('Meena ko do kilo cheeni, 50 udhaar baaki cash', fresh());
  assert.equal(p.paidMode, 'except');
  assert.equal(p.udhaarAmount, 5000);
});

test('Devanagari कैश, यूपीआई, क्रेडिट are heard as cash, UPI and udhaar', () => {
  const s = fresh();
  assert.equal(parseUtterance('अनिल ने तीन अंडे और एक ब्रेड लिया, कैश', s).paidMode, 'all');
  assert.equal(parseUtterance('मीना को एक किलो चीनी दी, यूपीआई से', s).via, 'upi');
  assert.equal(parseUtterance('सुनीता को दो किलो आटा क्रेडिट पर', s).paidMode, 'none');
});

test('asked "Ramesh Gupta or Ramesh Yadav?", "dono nahi, naya customer Rajesh" makes a new customer', () => {
  const t = talk(['Rajesh ko ek kilo cheeni diya, cash', 'dono nahi, naya customer Rajesh']);
  assert.equal(t.pending.req.customer.status, 'new');
  assert.equal(t.pending.req.customer.name, 'Rajesh');
});

test('asked which Ramesh, a bare word that is not "no" or "new" never makes a customer', () => {
  const t = talk(['Ramesh ko ek kilo cheeni diya, cash', 'Rajesh']);
  assert.equal(t.pending.slot, 'customer_choice');
});

test('"pichla galat" right after a spoken udhaar undoes that udhaar', () => {
  const t = talk(['Vikas ne 500 ki bill par 200 UPI se diye baaki udhaar', 'haan', 'pichla galat hai, undo karo']);
  assert.match(t.say, /विकास पवार, 300/);
});

test('a rate is multiplied by the quantity: "at 55 a kilo", "chalis rupaye ka ek"', () => {
  assert.equal(talk(['Give Meena Joshi two kilos of rice at 55 a kilo, she paid 100'], 'en').pending.draft.total, 11000);
  const t = talk(['विकास को तीन साबुन दिए, चालीस रुपये का एक, कैश']);
  assert.deepEqual(rupees(t.pending.draft), { total: 120, paid: 120, udhaar: 0 });
});

test('"a soap", "a kilo of poha" are one; "half a kilo of besan" is half', () => {
  const s = fresh();
  assert.deepEqual(parseUtterance('Sunil Patil took a soap and a packet of Maggi', s).lines.map((l) => l.q), [1 * Q, 1 * Q]);
  assert.equal(parseUtterance('Ramesh Yadav took a kilo of poha', s).lines[0].q, 1 * Q);
  assert.equal(parseUtterance('Sold half a kilo of besan to Anil for cash', s).lines[0].q, Q / 2);
});

test('"two hundred and fifty" is 250, "paid thirty" keeps the thirty', () => {
  const s = fresh();
  assert.equal(parseUtterance('Sunita Deshmukh gave me two hundred and fifty rupees', s).amount, 25000);
  assert.equal(parseUtterance('Ramesh Yadav took a kilo of poha and paid thirty, the rest is credit', s).paid, 3000);
});

test('"dedh sau ka saman liya, sau diye": goods with no items named, the rest on udhaar', () => {
  const p = parseUtterance('Ramesh Gupta ne dedh sau ka saman liya, sau diye', fresh());
  assert.equal(p.intent, 'udhaar_add');
  assert.equal(p.amount, 5000);
});

test('"tel diya, 250 ka, udhaar mein": all of it on udhaar', () => {
  const t = talk(['Suresh ko ek packet tel diya, 250 ka, udhaar mein']);
  assert.deepEqual(rupees(t.pending.draft), { total: 250, paid: 0, udhaar: 250 });
});

test('"35 each", "one fifty", "एकशे ऐंशी": rates and compound numbers, never a fractional bill', () => {
  assert.equal(talk(['Sold Ramesh Yadav three soaps at thirty five each, he paid cash'], 'en').pending.draft.total, 10500);
  const t = talk(['Sunita Deshmukh took five kilos of rice, three hundred total, paid one fifty, rest is credit'], 'en');
  assert.deepEqual(rupees(t.pending.draft), { total: 300, paid: 150, udhaar: 150 });
  const m = talk(['रमेश गुप्ताला तीन किलो तांदूळ दिले, एकशे ऐंशी रुपये, शंभर दिले'], 'mr');
  assert.deepEqual(rupees(m.pending.draft), { total: 180, paid: 100, udhaar: 80 });
});

test('"How much sugar do we have in stock" is a stock question, not 2 kg arriving', () => {
  assert.equal(parseUtterance('How much sugar do we have in stock', fresh()).intent, 'ask_stock');
});

// ---------- names said again, second answers, corrections, intents ----------

test('"Vikas Pawar, I mean Meena Joshi": the name after the correction wins', () => {
  const p = parseUtterance('Uh, give Vikas Pawar, I mean Meena Joshi, two litres of milk, she will pay later', fresh());
  assert.equal(p.customer.status, 'matched');
  assert.equal(fresh().customers.find((c) => c.id === p.customer.id).name, 'Meena Joshi');
  assert.equal(p.paidMode, 'none');
});

test('"Ramesh ne nahi diye, Sunita ne 100 diye" is not read as a self-correction', () => {
  const s = fresh();
  const p = parseUtterance('Ramesh Gupta ne nahi diye, Sunita ne 100 diye', s);
  assert.notEqual(s.customers.find((c) => c.id === p.customer.id)?.name, 'Sunita Deshmukh');
});

test('Marathi "सुनीलला" is Sunil, not "Sunil or Sunita"', () => {
  const s = fresh();
  const p = parseUtterance('सुनीलला दोन किलो साखर दिली, शंभर रुपये दिले', s);
  assert.equal(s.customers.find((c) => c.id === p.customer.id).name, 'Sunil Patil');
});

test('a second answer can rename the customer and say how it was paid', () => {
  const a = talk(['Ramesh Gupta ne chai patti li', 'nahi nahi Ramesh Yadav ne, aadha kilo', 'sab udhaar']);
  assert.match(a.say, /रमेश यादव/);
  const b = talk(['सुनील पाटील ने दूध लिया', 'नहीं नहीं, दो लीटर, उधार']);
  assert.deepEqual(rupees(b.pending.draft), { total: 120, paid: 0, udhaar: 120 });
  const c = talk(['Suresh Jain took two kilos of atta', 'actually three kilos, cash'], 'en');
  assert.deepEqual(rupees(c.pending.draft), { total: 135, paid: 135, udhaar: 0 });
});

test('fixing the card: "nahi, teen kilo, udhaar" changes the quantity and the payment', () => {
  const t = talk(['Meena ko 2 kilo cheeni diya, cash', 'nahi, teen kilo, udhaar']);
  assert.deepEqual(rupees(t.pending.draft), { total: 135, paid: 0, udhaar: 135 });
});

test('correcting the last entry previews the balance without the old entry', () => {
  const t = talk(['आखिरी एंट्री गलत है, सौ नहीं डेढ़ सौ था']);
  assert.match(t.say, /90 ही बाकी था, 60 एडवांस/);
  const saved = respond(t.state, t.pending, 'haan', { now: NOW, lang: 'hi' });
  assert.match(saved.say, /60 रुपये एडवांस/);
});

test('"she will pay later" is not a supplier ("se"): a sale to Meena on udhaar', () => {
  const p = parseUtterance('Add 2 kg rice for Meena, she will pay later', fresh());
  assert.equal(p.intent, 'sale');
  assert.equal(p.customer.status, 'matched');
  assert.equal(p.paidMode, 'none');
  assert.equal(parseUtterance('bees kilo cheeni Sharma se aayi', fresh()).intent, 'stock_in');
});

test('"Today I sold five eggs and a bread for cash" records a sale; "aaj kitni cheeni biki" asks', () => {
  assert.equal(parseUtterance('Today I sold five eggs and a bread for cash', fresh()).intent, 'sale');
  assert.equal(parseUtterance('aaj kitni cheeni biki', fresh()).intent, 'ask_today');
});

test('"kal ka total bata do" and "aaj ka total batao" are the day summaries', () => {
  const k = parseUtterance('kal ka total bata do', fresh());
  assert.equal(k.intent, 'ask_period');
  assert.equal(k.period, 'yesterday');
  assert.equal(parseUtterance('aaj ka total batao', fresh()).intent, 'ask_day_summary');
});

test('"Rajesh" near two Rameshes: offered as a new customer too, and "naya" takes it', () => {
  const t = talk(['राजेश को एक किलो चीनी दी, कैश', 'नया ग्राहक']);
  assert.equal(t.pending.req.customer.status, 'new');
  assert.equal(t.pending.req.customer.local, 'राजेश');
  const exact = talk(['Ramesh ko ek kilo cheeni diya, cash']);
  assert.equal(exact.say, 'रमेश गुप्ता या रमेश यादव?');
});

test('correcting a spoken udhaar: "350 nahi 150 tha" saves 150', () => {
  const t = talk(['Vikas ka 350 udhaar likh do', 'haan', 'आखिरी एंट्री गलत है, 350 नहीं 150 था']);
  assert.equal(t.pending.draft.amount, 15000);
  assert.match(t.say, /150 रुपये उधार। अब 150 बाकी/);
});

// The scenario round (13 Dec): reminder, credit limit, note and change, show a khata, period questions,
// udhaar age, "not given", stock warnings, ways of paying that are not known yet, a named UPI with no
// sale, one UPI for two orders, profit. The sentences also sit in the corpus; these tests check the shapes
// the app is wired to (action, remind, offerPayment, combo ...) and that no new entry type moves money.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { respond } from '../public/lib/dialog.js';
import { parseUtterance } from '../public/lib/parser.js';
import { buildSampleState } from '../public/lib/seed.js';
import * as L from '../public/lib/ledger.js';
import { reconcile } from '../public/lib/reconcile.js';
import { addArrival, acceptOffer, acceptCombo, bankCheck } from '../public/lib/payments.js';
import { replies } from '../public/lib/replies.js';
import { parsePaymentAlert } from '../public/lib/alerts.js';

const { Q } = L;
const NOW = new Date(2026, 11, 13, 15, 0, 0);
const at = (min) => new Date(NOW.getTime() + min * 60_000);
const day = (n) => new Date(2026, 11, 13 + n, 11, 0, 0);
const shop = () => buildSampleState(NOW);
const cust = (s, name) => s.customers.find((c) => c.name === name).id;
const item = (s, key) => s.items.find((i) => i.key === key).id;
const stockOf = (s, key) => L.stockLevels(s).get(item(s, key));

function talk(lines, state = shop(), lang = 'hi') {
  let pending = null;
  const outs = [];
  for (const line of lines) {
    const out = respond(state, pending, line, { now: NOW, lang, lock: true });
    state = out.state;
    pending = out.pending;
    outs.push(out);
  }
  return { state, pending, outs, said: outs.map((o) => o.say), last: outs.at(-1) };
}

// ---------- 1. reminder ----------

test('reminder: "Suresh ko yaad dilao" adds no udhaar and returns the remind action', () => {
  const s = shop();
  for (const [text, lang] of [['Suresh ko yaad dilao', 'hi'], ['सुरेश को याद दिलाओ', 'hi'], ['Suresh ko reminder bhejo', 'hi'], ['remind Suresh', 'en']]) {
    const t = talk([text], s, lang);
    assert.equal(parseUtterance(text, s).intent, 'remind', text);
    assert.equal(t.last.action, 'remind', text);
    assert.deepEqual(t.last.remind, { customerId: cust(s, 'Suresh Jain'), balance: 80000, days: 9 }, text);
    assert.equal(t.pending, null);
    assert.deepEqual(t.state.entries, s.entries, `${text}: the books must not change`);
  }
  assert.match(talk(['Suresh ko yaad dilao']).said[0], /सुरेश जैन का 800 बाकी है, 9 दिन से। WhatsApp/);
});

test('reminder: an amount in the sentence is never udhaar; two Rameshes are asked; Marathi; nobody owes', () => {
  const s = shop();
  const t = talk(['Suresh ko yaad dilao 800 baaki hai'], s);
  assert.equal(t.last.action, 'remind');
  assert.deepEqual(t.state.entries, s.entries);
  const two = talk(['Ramesh ko reminder bhejo', 'Yadav'], s);
  assert.equal(two.outs[0].action, undefined);
  assert.match(two.said[0], /या/);
  assert.equal(two.last.action, 'remind');
  assert.equal(two.last.remind.balance, 50000);
  const mr = talk(['Sunita la athvan kara'], s, 'mr');
  assert.equal(mr.last.action, 'remind');
  assert.match(mr.said[0], /बाकी आहेत/);
  const none = talk(['Vikas ko yaad dilao'], s);
  assert.equal(none.last.action, undefined);
  assert.match(none.said[0], /कुछ बाकी नहीं/);
});

// ---------- 6. udhaar age ----------

test('udhaarAge pays the oldest udhaar first and ignores what is already paid', () => {
  let s = shop();
  const id = cust(s, 'Sunita Deshmukh'); // 350, from 7 days ago
  assert.equal(L.udhaarAge(s, id, NOW), 7);
  s = L.record(s, L.quoteUdhaar(s, { customerId: id, amount: 5000 }), { now: day(-1) }).state; // +50, yesterday
  assert.equal(L.udhaarAge(s, id, NOW), 7);
  // A 350 payment clears the old 350; only the newer 50 is left: 1 day.
  s = L.record(s, L.quotePayment(s, { customerId: id, amount: 35000 }), { now: day(-1) }).state;
  assert.equal(L.udhaarAge(s, id, NOW), 1);
  s = L.record(s, L.quotePayment(s, { customerId: id, amount: 5000 }), { now: NOW }).state;
  assert.equal(L.udhaarAge(s, id, NOW), null, 'paid up');
  assert.equal(L.udhaarAge(shop(), cust(shop(), 'Vikas Pawar'), NOW), null);
});

test('the debtors list is oldest first, with days', () => {
  const s = shop();
  const list = L.debtorsByAge(s, NOW);
  assert.deepEqual(list.map((d) => d.days), [9, 8, 7, 6, 5, 4]);
  assert.equal(list[0].customer.name, 'Suresh Jain');
  const t = talk(['kiska kitna udhaar baaki']);
  assert.match(t.said[0], /^6 ग्राहकों का उधार बाकी है: सुरेश जैन 800 \(9 दिन\), मीना जोशी 40 \(8 दिन\)/);
  assert.equal(L.topDebtors(s)[0].customer.name, 'Suresh Jain');
  assert.equal(L.topDebtors(s)[1].customer.name, 'Ramesh Yadav', 'the biggest-first list is unchanged');
});

test('"Suresh ka udhaar kab se baaki hai" answers with the days', () => {
  for (const text of ['Suresh ka udhaar kab se baaki hai', 'सुरेश का उधार कब से बाकी है']) {
    assert.equal(parseUtterance(text, shop()).intent, 'ask_udhaar_age');
    assert.equal(talk([text]).said[0], 'सुरेश जैन का 800 बाकी है, 9 दिन से।');
  }
  assert.match(talk(['how long has Suresh owed'], shop(), 'en').said[0], /Suresh Jain owes ₹800, for 9 days/);
});

// ---------- 4. show a khata ----------

test('show a khata: action show_customer with the customer, the balance and the age', () => {
  const s = shop();
  for (const text of ['Sunita ka khata dikhao', 'Sunita ka hisaab dikhao', 'Sunitacha khata dakhva', 'सुनीता का खाता दिखाओ', 'सुनीताचा खाता दाखवा']) {
    const t = talk([text], s);
    assert.equal(parseUtterance(text, s).intent, 'show_khata', text);
    assert.equal(t.last.action, 'show_customer', text);
    assert.equal(t.last.customerId, cust(s, 'Sunita Deshmukh'), text);
    assert.match(t.said[0], /सुनीता देशमुख का 350 बाकी है, 7 दिन से/, text);
    assert.deepEqual(t.state.entries, s.entries);
  }
  assert.equal(parseUtterance('Sunita ka kitna baaki hai', s).intent, 'ask_balance', 'a plain balance question is still the balance');
});

// ---------- 2. credit limit ----------

test('credit limit: confirm card, saved as a limit entry, limitOf reads it, no balance moves', () => {
  const s = shop();
  for (const text of ['Ramesh Yadav ki limit 500 rakho', 'limit 500 kar do Ramesh Yadav ki', 'रमेश यादव की लिमिट 500 रखो']) {
    assert.equal(parseUtterance(text, s).intent, 'set_limit', text);
    const t = talk([text, 'haan'], s);
    assert.match(t.said[0], /रमेश यादव की उधार लिमिट 500 रुपये रखूँ\? सही है\?/, text);
    const e = t.state.entries.at(-1);
    assert.deepEqual([e.type, e.customerId, e.amount], ['limit', cust(s, 'Ramesh Yadav'), 50000], text);
    assert.equal(L.limitOf(t.state, cust(s, 'Ramesh Yadav')), 50000);
    assert.equal(L.limitOf(t.state, cust(s, 'Ramesh Gupta')), null);
    for (const c of s.customers) assert.equal(L.balanceOf(t.state, c.id), L.balanceOf(s, c.id));
  }
  const asked = talk(['Ramesh ki limit 500 rakho', 'Yadav', 'haan'], s);
  assert.equal(asked.state.entries.at(-1).type, 'limit');
  const noAmount = talk(['Sunita ki limit rakho', '300', 'haan'], s);
  assert.equal(noAmount.said[0], 'कितने रुपये की लिमिट?');
  assert.equal(L.limitOf(noAmount.state, cust(s, 'Sunita Deshmukh')), 30000);
});

test('a sale that takes a customer past their limit warns in the read-back', () => {
  let s = shop();
  const yadav = cust(s, 'Ramesh Yadav'); // owes 500
  s = L.record(s, L.quoteLimit(s, { customerId: yadav, amount: 60000 }), { now: NOW }).state;
  const big = talk(['Ramesh Yadav ne chai patti ek kilo li, udhaar'], s);
  assert.match(big.said[0], /^ध्यान दें, रमेश यादव की लिमिट 600 रुपये है, इस उधार से 900 हो जाएगा। /);
  const small = talk(['Ramesh Yadav ne ek kilo cheeni li, udhaar'], s);
  assert.doesNotMatch(small.said[0], /लिमिट/, '545 is under the limit');
  assert.equal(replies('en').overLimit('Ramesh Yadav', '600', '900'), "Note: Ramesh Yadav's limit is ₹600; this udhaar takes it to ₹900.");
  const paid = talk(['Ramesh Yadav ne chai patti ek kilo li, cash'], s);
  assert.doesNotMatch(paid.said[0], /लिमिट/, 'paid in full adds no udhaar');
  // Still saved after haan: a warning, not a refusal.
  assert.equal(talk(['Ramesh Yadav ne chai patti ek kilo li, udhaar', 'haan'], s).state.entries.at(-1).type, 'sale');
});

// ---------- 3. note given, change due ----------

test('"500 ka note diya" with a sale: tendered 500, change 440, saved with both', () => {
  const s = shop();
  for (const text of ['Ek kilo chawal liya, 500 ka note diya, baaki wapas kiya', 'ek kilo chawal, 500 ka note diya', 'एक किलो चावल, 500 का नोट दिया']) {
    const t = talk([text, 'haan'], s);
    assert.match(t.said[0], /440 वापस दीजिए/, text);
    const e = t.state.entries.at(-1);
    assert.deepEqual([e.type, e.total, e.paid, e.udhaar, e.tendered, e.change], ['sale', 6000, 6000, 0, 50000, 44000], text);
    assert.equal(e.via, undefined);
  }
  const en = talk(['two kg rice, gave a 500 note'], s, 'en');
  assert.match(en.said[0], /Give back ₹380 change/);
});

test('a note said while the sale card is open adds the change; "baaki wapas kiya" is never a return', () => {
  const s = shop();
  const t = talk(['ek kilo chawal liya', '100 ka note diya'], s);
  assert.match(t.said[1], /चावल 1 किलो। कुल 60, पूरे पैसे मिले \(नकद\)। 40 वापस दीजिए/);
  assert.equal(t.last.pending.req.intent, 'sale');
  const back = talk(['ek litre doodh liya', '500 ka note diya, baaki wapas kiya', 'haan'], s);
  assert.equal(back.state.entries.at(-1).type, 'sale');
  assert.equal(back.state.entries.at(-1).change, 44000);
  // Asked how much was paid: the note answers it.
  const asked = talk(['Meena ne ek kilo chawal liya', '100 ka note diya', 'haan'], s);
  const e = asked.state.entries.at(-1);
  assert.deepEqual([e.paid, e.udhaar, e.tendered, e.change], [6000, 0, 10000, 4000]);
  // A note smaller than the bill is part-paid, the rest udhaar for a named customer.
  const part = talk(['Meena ne do kilo chawal liya, 50 ka note diya', 'haan'], s);
  const p = part.state.entries.at(-1);
  assert.deepEqual([p.paid, p.udhaar, p.change], [5000, 7000, 0]);
  // With no sale card there is nothing to attach it to, and nothing is written.
  const none = talk(['500 ka note diya'], s);
  assert.deepEqual(none.state.entries, s.entries);
  assert.match(none.said[0], /किस बिक्री का नोट/);
});

// ---------- 5. periods ----------

test('top items and udhaar given work for today, yesterday, week and month', () => {
  let s = shop();
  // Yesterday: 280 of dal on udhaar to Meena, and 100 of udhaar said by voice.
  const sale = L.quoteSale(s, { customerId: cust(s, 'Meena Joshi'), lines: [{ itemId: item(s, 'dal'), q: 2 * Q }], paid: 0 });
  s = L.record(s, sale, { now: day(-1) }).state;
  s = L.record(s, L.quoteUdhaar(s, { customerId: cust(s, 'Meena Joshi'), amount: 10000 }), { now: day(-1) }).state;
  assert.deepEqual(L.udhaarGiven(s, 'yesterday', NOW), { amount: 38000, count: 2 });
  assert.equal(L.udhaarGiven(s, 'today', NOW).amount, L.dayStats(s, NOW).newUdhaar);
  assert.equal(L.udhaarGiven(s, 'yesterday', NOW).amount, L.dayStats(s, day(-1)).newUdhaar);
  for (const [text, re] of [['Kal kitna udhaar diya?', /^कल 380 रुपये का उधार दिया, 2 बार/], ['kal kitna udhar diya', /380/],
    ['aaj kitna udhaar diya', /^आज /], ['is hafte kitna udhaar diya', /^पिछले 7 दिन में/], ['is mahine kitna udhaar diya', /^इस महीने/]]) {
    assert.equal(parseUtterance(text, s).intent, 'ask_udhaar_given', text);
    assert.match(talk([text], s).said[0], re, text);
  }
  assert.match(talk(['how much udhaar did I give yesterday'], s, 'en').said[0], /^Yesterday: ₹380 given on udhaar, 2 times/);
  assert.match(talk(['कल कितना उधार दिया?'], s).said[0], /^कल 380/);
  assert.match(talk(['काल किती उधारी दिली'], s, 'mr').said[0], /^काल 380 रुपयांची उधारी दिली/);

  const month = parseUtterance('Is mahine sabse zyada kya bika?', s);
  assert.deepEqual([month.intent, month.period], ['ask_top_item', 'month']);
  assert.match(talk(['Is mahine sabse zyada kya bika?'], s).said[0], /^इस महीने सबसे ज़्यादा बिका: /);
  assert.equal(parseUtterance('aaj sabse zyada kya bika', s).period, 'today');
  assert.equal(parseUtterance('kal sabse zyada kya bika', s).period, 'yesterday');
  assert.equal(parseUtterance('is hafte sabse zyada kya bika', s).period, 'week');
  assert.match(talk(['what sold the most this month'], s, 'en').said[0], /^This month, best sellers: /);
  assert.match(talk(['या महिन्यात सर्वात जास्त काय विकले'], s, 'mr').said[0], /^या महिन्यात सगळ्यात जास्त विकले/);
  assert.match(talk(['kal sabse zyada kya bika'], s).said[0], /^कल सबसे ज़्यादा बिका: तूर दाल 280, आटा 90/);
  assert.match(talk(['aaj sabse zyada kya bika'], s).said[0], /^आज सबसे ज़्यादा बिकने वाला सामान: तेल/);
  assert.match(talk(['is mahine kitna becha'], s).said[0], /^इस महीने .* रुपये की बिक्री हुई/);
});

test('periodBounds: today, yesterday, a week with today, the month so far', () => {
  const [a, b] = L.periodBounds('week', NOW);
  assert.equal(Math.round((b - a) / 86_400_000), 7);
  assert.equal(new Date(L.periodBounds('month', NOW)[0]).getDate(), 1);
  assert.ok(L.inPeriod(day(-1), 'yesterday', NOW));
  assert.ok(!L.inPeriod(day(-1), 'today', NOW));
  assert.ok(!L.inPeriod(new Date(2026, 10, 30), 'month', NOW));
});

// ---------- 7. not given ----------

test('"not given": a shortage is written at once, nothing is sold, the reminder is offered when they owe', () => {
  const s = shop();
  for (const text of ['Ramesh Gupta ne cheeni maangi par khatam thi', 'Ramesh Gupta ko cheeni nahi di, pehle udhaar chukao', 'रमेश गुप्ता ने चीनी मांगी पर खतम थी', 'Ramesh Gupta ko cheeni nahi di']) {
    assert.equal(parseUtterance(text, s).intent, 'not_given', text);
    const t = talk([text], s);
    assert.equal(t.pending, null);
    assert.equal(t.state.entries.length, s.entries.length + 1, text);
    const e = t.state.entries.at(-1);
    assert.deepEqual([e.type, e.itemIds, e.customerId], ['shortage', [item(s, 'cheeni')], cust(s, 'Ramesh Gupta')], text);
    assert.deepEqual(t.last.saved, e);
    assert.match(t.said[0], /^खाते में कुछ नहीं लिखा। चीनी मंगवाने की सूची में जोड़ दिया। रमेश गुप्ता का 120 बाकी है/, text);
    assert.equal(t.last.action, 'remind', text);
    assert.deepEqual(t.last.remind, { customerId: cust(s, 'Ramesh Gupta'), balance: 12000, days: 5 }, text);
    for (const c of s.customers) assert.equal(L.balanceOf(t.state, c.id), L.balanceOf(s, c.id));
    assert.deepEqual([...L.stockLevels(t.state)], [...L.stockLevels(s)]);
    assert.deepEqual(L.dayStats(t.state, NOW), L.dayStats(s, NOW));
  }
  // Someone who owes nothing: no reminder. No name at all: a shortage with no customer.
  const clear = talk(['Vikas ne cheeni maangi par khatam thi'], s);
  assert.equal(clear.last.action, undefined);
  assert.equal(clear.state.entries.at(-1).customerId, cust(s, 'Vikas Pawar'));
  const anon = talk(['cheeni maangi thi par khatam thi'], s);
  assert.equal(parseUtterance('cheeni maangi thi par khatam thi', s).intent, 'not_given');
  assert.equal(anon.state.entries.at(-1).customerId, null);
  // The two Rameshes are asked which.
  const two = talk(['Ramesh ne cheeni maangi par khatam thi', 'Gupta'], s);
  assert.equal(two.state.entries.at(-1).customerId, cust(s, 'Ramesh Gupta'));
  assert.equal(two.last.action, 'remind');
});

test('shortages: most recent first, on the order list, gone when stock arrives; real sales are not shortages', () => {
  let s = shop();
  s = talk(['Vikas ne cheeni maangi par khatam thi'], s).state;
  s = talk(['Anil ne tel maanga, nahi tha'], s).state;
  const list = L.shortages(s);
  assert.deepEqual(list.map((x) => x.item.key), ['tel', 'cheeni']);
  assert.equal(list[0].customerId, cust(s, 'Anil Shinde'));
  const order = L.reorderList(s);
  assert.ok(order.some((x) => x.item.key === 'cheeni' && x.shortage && x.order > 0));
  assert.match(talk(['kya mangwana hai'], s).said[0], /चीनी/);
  s = L.record(s, L.quoteStockIn(s, { lines: [{ itemId: item(s, 'cheeni'), q: 10 * Q }] }), { now: at(5) }).state;
  assert.deepEqual(L.shortages(s).map((x) => x.item.key), ['tel']);
  // Words that merely contain "nahi" and "diya" stay what they were.
  for (const text of ['Sunita ne do kilo cheeni li, kuch nahi diya', 'Anil ne cheeni li, udhaar nahi diya, cash diya', 'Ramesh ne paise nahi diye']) {
    assert.notEqual(parseUtterance(text, shop()).intent, 'not_given', text);
  }
  assert.equal(parseUtterance('cheeni nahi, chawal diya', shop()).intent, 'sale');
});

// ---------- 8. stock ----------

test('a sale at 0 stock warns; more than the stock warns; items never counted do not', () => {
  let s = shop();
  s = L.record(s, L.quoteStockCount(s, { itemId: item(s, 'cheeni'), counted: 0 }), { now: at(-30) }).state;
  const t = talk(['Vikas ne ek kilo cheeni li, cash'], s);
  assert.match(t.said[0], /^चीनी स्टॉक में नहीं है, फिर भी लिखूँ\? विकास पवार: चीनी 1 किलो/);
  assert.match(talk(['one kg sugar, cash'], s, 'en').said[0], /^Sugar is out of stock\. Write it anyway\?/);
  assert.match(talk(['साखर एक किलो, रोख'], s, 'mr').said[0], /^साखर स्टॉकमध्ये नाही, तरीही लिहू\?/);
  assert.equal(talk(['Vikas ne ek kilo cheeni li, cash', 'haan'], s).state.entries.at(-1).type, 'sale', 'a warning, not a refusal');
  assert.match(talk(['Vikas ne paanch kilo atta liya cash'], shop()).said[0], /^ध्यान दें, स्टॉक में आटा 4 किलो ही है।/);
  const added = talk(['ek kilo kaju 800 rupaye kilo, cash', '800', 'haan'], shop());
  assert.doesNotMatch(added.said.join(' '), /स्टॉक में नहीं/);
});

test('needsRecount lists items whose stock went below zero', () => {
  let s = shop();
  assert.deepEqual(L.needsRecount(s), []);
  const sale = L.quoteSale(s, { lines: [{ itemId: item(s, 'atta'), q: 6 * Q }], paid: 'all' }); // 4 kg in stock
  s = L.record(s, sale, { now: at(1) }).state;
  assert.deepEqual(L.needsRecount(s).map((x) => [x.item.key, x.q]), [['atta', -2 * Q]]);
  assert.match(talk(['atta ek kilo cash'], s).said[0], /^आटा स्टॉक में नहीं है, फिर भी लिखूँ\?/);
  s = L.record(s, L.quoteStockCount(s, { itemId: item(s, 'atta'), counted: 10 * Q }), { now: at(2) }).state;
  assert.deepEqual(L.needsRecount(s), []);
});

// ---------- 9. how it was paid is not known ----------

test('a sale with no customer and no payment words is saved via unknown, paid in full', () => {
  const s = shop();
  const t = talk(['1 kilo chawal'], s);
  assert.match(t.said[0], /^चावल 1 किलो। कुल 60, पूरे पैसे मिले \(पैसे कैसे दिए, बाद में चुन सकते हैं\)। सही है\?/);
  const saved = talk(['1 kilo chawal', 'haan'], s).state.entries.at(-1);
  assert.deepEqual([saved.type, saved.via, saved.paid, saved.udhaar, saved.total], ['sale', 'unknown', 6000, 0, 6000]);
  assert.equal(talk(['1 kilo chawal cash', 'haan'], s).state.entries.at(-1).via, undefined);
  assert.equal(talk(['1 kilo chawal UPI se', 'haan'], s).state.entries.at(-1).via, 'upi');
  assert.equal(talk(['Meena ne 1 kilo chawal liya, cash', 'haan'], s).state.entries.at(-1).via, undefined);
  assert.equal(talk(['1 kilo chawal becha', 'haan'], s).state.entries.at(-1).via, undefined, 'told as sold at the counter: cash');
  // The card can be fixed by voice.
  assert.equal(talk(['1 kilo chawal', 'nahi, UPI se', 'haan'], s).state.entries.at(-1).via, 'upi');
  assert.equal(talk(['1 kilo chawal', 'nahi, cash', 'haan'], s).state.entries.at(-1).via, undefined);
});

test('dayStats counts unknown-way money in its own field, not as cash', () => {
  let s = shop();
  const before = L.dayStats(s, NOW);
  s = talk(['1 kilo chawal', 'haan'], s).state;
  const d = L.dayStats(s, NOW);
  assert.equal(d.unknown, 6000);
  assert.equal(d.cash, before.cash);
  assert.equal(d.sales, before.sales + 6000);
  assert.equal(before.unknown, 0);
  assert.match(talk(['aaj ka hisaab'], s).said[0], /60 रुपये कैसे आए, यह चुना नहीं/);
});

test('reconcile: an exact UPI within 5 minutes confirms an unknown-way sale; otherwise it is undecided, never missing', () => {
  let s = shop();
  const a = L.record(s, L.quoteSale(s, { lines: [{ itemId: item(s, 'chawal'), q: Q }], paid: 'all', via: 'unknown' }), { now: at(0) });
  s = a.state;
  assert.equal(a.entry.via, 'unknown');
  assert.equal(reconcile(s).rows.get(a.entry.id).status, 'undecided');
  assert.equal(reconcile(s).totals.undecided, 1);
  // A bank check later: still not missing, never chased.
  const checked = bankCheck(s, '', { now: at(60) });
  assert.equal(reconcile(checked.state).rows.get(a.entry.id).status, 'undecided');
  assert.deepEqual(checked.missing, []);
  assert.equal(reconcile(checked.state).totals.missing, 0);
  // 60 rupees by UPI 2 minutes later.
  const got = addArrival(s, { amount: 6000, source: 'soundbox' }, { now: at(2) });
  assert.equal(got.matched.entryId, a.entry.id);
  const row = reconcile(got.state).rows.get(a.entry.id);
  assert.deepEqual([row.status, row.unknown], ['confirmed', true]);
  assert.equal(reconcile(got.state).totals.verifiedAmount, 6000);
  // Too late (6 minutes) or another amount: not matched.
  assert.equal(addArrival(s, { amount: 6000, source: 'soundbox' }, { now: at(6) }).matched, null);
  assert.equal(addArrival(s, { amount: 5000, source: 'soundbox' }, { now: at(1) }).matched, null);
  // A sale known to be UPI gets the money before an unknown-way one of the same amount.
  const upi = L.record(s, L.quoteSale(s, { lines: [{ itemId: item(s, 'chawal'), q: Q }], paid: 'all', via: 'upi' }), { now: at(1) });
  assert.equal(addArrival(upi.state, { amount: 6000, source: 'soundbox' }, { now: at(2) }).matched.entryId, upi.entry.id);
  // A UPI that settled it counts as UPI when the day is told.
  const said = talk(['aaj ka hisaab'], got.state).said[0];
  assert.doesNotMatch(said, /कैसे आए, यह चुना नहीं/);
});

test('setHowPaid: cash, UPI or udhaar is a correction; udhaar needs a customer', () => {
  let s = shop();
  const sale = L.record(s, L.quoteSale(s, { lines: [{ itemId: item(s, 'chawal'), q: 2 * Q }], paid: 'all', via: 'unknown' }), { now: at(0) });
  s = sale.state;
  const meena = cust(s, 'Meena Joshi');
  const cash = L.setHowPaid(s, sale.entry.id, 'cash', { now: at(1) });
  assert.equal(cash.entry.via, undefined);
  assert.equal(cash.entry.replaces, sale.entry.id);
  assert.ok(L.isReversed(cash.state, sale.entry.id));
  assert.equal(L.dayStats(cash.state, NOW).unknown, 0);
  const upi = L.setHowPaid(s, sale.entry.id, 'upi', { now: at(1) });
  assert.equal(upi.entry.via, 'upi');
  assert.equal(reconcile(upi.state).rows.get(upi.entry.id).status, 'waiting');
  assert.throws(() => L.setHowPaid(s, sale.entry.id, 'udhaar', { now: at(1) }), (e) => e.code === 'udhaar_needs_customer');
  const ud = L.setHowPaid(s, sale.entry.id, 'udhaar', { customerId: meena, now: at(1) });
  assert.deepEqual([ud.entry.paid, ud.entry.udhaar, ud.entry.customerId], [0, 12000, meena]);
  assert.equal(L.balanceOf(ud.state, meena), L.balanceOf(s, meena) + 12000);
  assert.equal(L.dayStats(ud.state, NOW).unknown, 0);
  assert.throws(() => L.setHowPaid(cash.state, cash.entry.id, 'upi'), (e) => e.code === 'not_unknown');
  assert.throws(() => L.setHowPaid(cash.state, sale.entry.id, 'cash'), (e) => e.code === 'cannot_change');
  assert.throws(() => L.setHowPaid(s, sale.entry.id, 'cheque'), (e) => e.code === 'bad_mode');
  assert.equal(stockOf(ud.state, 'chawal'), stockOf(s, 'chawal'), 'the stock moved once, not twice');
});

// ---------- 10. a named UPI with no sale ----------

test('addArrival: a payer who owes is offered a payment; accepting links it and reconcile shows it confirmed', () => {
  const s = shop();
  const suresh = cust(s, 'Suresh Jain');
  const got = addArrival(s, { amount: 80000, source: 'alert', payer: 'Suresh Jain', app: 'PhonePe' }, { now: at(0) });
  assert.equal(got.matched, null);
  assert.deepEqual(got.offerPayment, { customerId: suresh, amount: 80000 });
  assert.equal(got.combo, null);
  assert.equal(reconcile(got.state).unmatched.length, 1);
  assert.equal(replies('hi').offerPayment('सुरेश जैन', 800), 'सुरेश जैन ने 800 UPI से दिए, खाते में जमा करूँ?');
  assert.equal(replies('hi').offerPayment('सुरेश जैन', '1,200'), 'सुरेश जैन ने 1,200 UPI से दिए, खाते में जमा करूँ?');
  const done = acceptOffer(got.state, got.entry.id, { now: at(1) });
  assert.deepEqual([done.entry.type, done.entry.customerId, done.entry.amount, done.entry.via, done.entry.arrivalId], ['payment', suresh, 80000, 'upi', got.entry.id]);
  assert.equal(L.balanceOf(done.state, suresh), 0);
  assert.equal(reconcile(done.state).rows.get(done.entry.id).status, 'confirmed');
  assert.equal(reconcile(done.state).unmatched.length, 0);
  // Still linked an hour later, outside the 5-minute window.
  const late = acceptOffer(got.state, got.entry.id, { now: at(120) });
  assert.equal(reconcile(late.state).rows.get(late.entry.id).status, 'confirmed');
  assert.throws(() => acceptOffer(done.state, got.entry.id), (e) => e.code === 'already_linked');
  // No offer: owes nothing, unknown name, a first name two owing customers share, no name.
  assert.equal(addArrival(s, { amount: 500, source: 'alert', payer: 'Vikas Pawar' }, { now: at(0) }).offerPayment, null);
  assert.equal(addArrival(s, { amount: 500, source: 'alert', payer: 'Mohan Lal' }, { now: at(0) }).offerPayment, null);
  assert.equal(addArrival(s, { amount: 500, source: 'alert', payer: 'Ramesh' }, { now: at(0) }).offerPayment, null);
  assert.equal(addArrival(s, { amount: 500, source: 'alert' }, { now: at(0) }).offerPayment, null);
});

test('the alert text "Suresh Jain paid you ₹800" becomes an offer on his khata', () => {
  const s = shop();
  const alert = parsePaymentAlert({ app: 'com.phonepe.app', title: 'Suresh Jain paid you ₹800', text: '' });
  assert.deepEqual([alert.amount, alert.payer], [80000, 'Suresh Jain']);
  const got = addArrival(s, { amount: alert.amount, source: 'alert', payer: alert.payer, app: alert.app }, { now: at(0) });
  assert.equal(got.matched, null);
  assert.deepEqual(got.offerPayment, { customerId: cust(s, 'Suresh Jain'), amount: 80000 });
  const done = acceptOffer(got.state, got.entry.id, { now: at(1) });
  assert.equal(L.balanceOf(done.state, cust(s, 'Suresh Jain')), 0);
  assert.equal(reconcile(done.state).totals.confirmed, 1);
});

test('a payer that matches a sale is matched, not offered; a surname picks between two Rameshes', () => {
  let s = shop();
  const suresh = cust(s, 'Suresh Jain');
  const sold = L.record(s, L.quoteSale(s, { customerId: suresh, lines: [{ itemId: item(s, 'chawal'), q: Q }], paid: 'all', via: 'upi' }), { now: at(0) }).state;
  const got = addArrival(sold, { amount: 6000, source: 'alert', payer: 'Suresh Jain' }, { now: at(1) });
  assert.ok(got.matched);
  assert.equal(got.offerPayment, null);
  s = shop();
  assert.equal(addArrival(s, { amount: 50000, source: 'alert', payer: 'Ramesh Yadav' }, { now: at(0) }).offerPayment.customerId, cust(s, 'Ramesh Yadav'));
});

// ---------- 11. one UPI paying two orders ----------

test('combo: a UPI that matches no sale, but 2 or 3 recent ones add up to it', () => {
  let s = shop();
  const mk = (key, n, via, min) => { const r = L.record(s, L.quoteSale(s, { lines: [{ itemId: item(s, key), q: n * Q }], paid: 'all', via }), { now: at(min) }); s = r.state; return r.entry; };
  const a = mk('biscuit', 6, 'upi', 0); // 60
  const b = mk('maggi', 2, 'unknown', 3); // 28
  const c = mk('poha', 1, 'upi', 5); // 60
  assert.deepEqual([a.total, b.total, c.total], [6000, 2800, 6000]);
  const got = addArrival(s, { amount: 14800, source: 'soundbox' }, { now: at(6) });
  assert.equal(got.matched, null);
  assert.deepEqual(got.combo, [a.id, b.id, c.id]);
  assert.equal(replies('hi').combo([60, 28, 60]), '60 + 28 + 60 मिलाकर 148 आए? हाँ बोलें।');
  assert.equal(replies('hi').combo(['60', '90']), '60 + 90 मिलाकर 150 आए? हाँ बोलें।');
  const linked = acceptCombo(got.state, got.entry.id, got.combo, { now: at(7) });
  assert.deepEqual([linked.entry.type, linked.entry.arrivalId, linked.entry.entryIds], ['upi_link', got.entry.id, [a.id, b.id, c.id]]);
  const truth = reconcile(linked.state);
  for (const e of [a, b, c]) assert.equal(truth.rows.get(e.id).status, 'confirmed', e.id);
  assert.equal(truth.unmatched.length, 0);
  assert.equal(truth.totals.verifiedAmount, 14800);
  // Two orders: 60 + 28 (only one pair adds up).
  const only = L.record(shop(), L.quoteSale(shop(), { lines: [{ itemId: item(s, 'biscuit'), q: 6 * Q }], paid: 'all', via: 'upi' }), { now: at(0) });
  const second = L.record(only.state, L.quoteSale(only.state, { lines: [{ itemId: item(s, 'maggi'), q: 2 * Q }], paid: 'all', via: 'unknown' }), { now: at(3) });
  assert.deepEqual(addArrival(second.state, { amount: 8800, source: 'soundbox' }, { now: at(6) }).combo, [only.entry.id, second.entry.id]);
  // Not an exact sum, or older than 10 minutes: no combo.
  assert.equal(addArrival(s, { amount: 9999, source: 'soundbox' }, { now: at(6) }).combo, null);
  assert.equal(addArrival(second.state, { amount: 8800, source: 'soundbox' }, { now: at(30) }).combo, null);
  // 28 + 60 happens twice (with the first 60 or with the second): which pair it is cannot be known, so none is offered.
  assert.equal(addArrival(s, { amount: 8800, source: 'soundbox' }, { now: at(6) }).combo, null);
});

test('acceptCombo refuses what does not add up, and what is not an open sale', () => {
  let s = shop();
  const a = L.record(s, L.quoteSale(s, { lines: [{ itemId: item(s, 'biscuit'), q: 6 * Q }], paid: 'all', via: 'upi' }), { now: at(0) });
  s = a.state;
  const b = L.record(s, L.quoteSale(s, { lines: [{ itemId: item(s, 'maggi'), q: 2 * Q }], paid: 'all', via: 'upi' }), { now: at(1) });
  s = b.state;
  const arr = addArrival(s, { amount: 8800, source: 'soundbox' }, { now: at(2) });
  assert.throws(() => acceptCombo(arr.state, arr.entry.id, [a.entry.id]), (e) => e.code === 'combo_needs_two');
  assert.throws(() => acceptCombo(arr.state, arr.entry.id, [a.entry.id, 'e999']), (e) => e.code === 'not_open_sale');
  const other = addArrival(arr.state, { amount: 9000, source: 'soundbox' }, { now: at(2) });
  assert.throws(() => acceptCombo(other.state, other.entry.id, [a.entry.id, b.entry.id]), (e) => e.code === 'combo_sum');
  assert.equal(acceptCombo(arr.state, arr.entry.id, [a.entry.id, b.entry.id]).entry.type, 'upi_link');
});

// ---------- 12. profit ----------

test('profit: answered for sold items with a purchase price, says how many have none, refuses when none has', () => {
  const s = shop();
  const t = talk(['aaj kitna munafa hua'], s);
  assert.match(t.said[0], /^आज करीब 51 रुपये का मुनाफ़ा हुआ, उन सामान पर जिनका खरीद दाम लिखा है। 3 बिके सामान का खरीद दाम नहीं लिखा/);
  assert.deepEqual(t.state.entries, s.entries);
  assert.equal(parseUtterance('aaj kitna munafa hua', s).intent, 'ask_profit');
  assert.match(talk(['today profit'], s, 'en').said[0], /^Today: about ₹51 profit, on the items that have a purchase price\. 3 sold items have no purchase price and are left out\./);
  assert.match(talk(['kal ka munafa kitna'], s).said[0], /^मुनाफ़ा अभी नहीं बता सकता/, 'yesterday sold only items with no purchase price');
  let none = shop();
  none = { ...none, entries: none.entries.filter((e) => e.type !== 'stock_in') };
  assert.match(talk(['aaj kitna munafa hua'], none).said[0], /^मुनाफ़ा अभी नहीं बता सकता/);
  assert.match(talk(['aaj kitna munafa hua'], { ...s, entries: s.entries.filter((e) => e.type !== 'sale') }).said[0], /^आज कोई बिक्री नहीं हुई/);
  // A discount on a bill is shared over its lines: 45 - 5 off - 39 cost = 1 more.
  let d = shop();
  d = L.record(d, L.quoteSale(d, { lines: [{ itemId: item(d, 'cheeni'), q: Q }], paid: 'all', discount: 500 }), { now: at(0) }).state;
  assert.match(talk(['aaj kitna munafa hua'], d).said[0], /करीब 52 रुपये का मुनाफ़ा/);
});

// ---------- the new entry types never move money, stock or balances ----------

test('limit, shortage and upi_link change no balance, stock or day money, and can be reversed', () => {
  const s = shop();
  let t = s;
  const limit = L.record(t, L.quoteLimit(t, { customerId: cust(t, 'Suresh Jain'), amount: 100000 }), { now: NOW }); t = limit.state;
  const shortage = L.record(t, L.quoteShortage(t, { itemIds: [item(t, 'tel')], customerId: null }), { now: NOW }); t = shortage.state;
  const arrival = L.record(t, L.quoteArrival({ amount: 700, source: 'soundbox' }), { now: NOW }); t = arrival.state;
  const link = L.record(t, { type: 'upi_link', arrivalId: arrival.entry.id, entryIds: ['e1', 'e2'] }, { now: NOW }); t = link.state;
  assert.deepEqual([...L.balances(t)], [...L.balances(s)]);
  assert.deepEqual([...L.stockLevels(t)], [...L.stockLevels(s)]);
  assert.deepEqual(L.dayStats(t, NOW), L.dayStats(s, NOW));
  assert.equal(L.totalUdhaar(t), L.totalUdhaar(s));
  const shown = L.visibleEntries(t).map((x) => x.entry.type);
  assert.ok(shown.includes('limit') && shown.includes('shortage'));
  assert.ok(!shown.includes('upi_link'), 'the link is plumbing, not a row');
  assert.equal(L.lastCorrectable(t).id, L.lastCorrectable(s).id, '"pichla galat" never undoes a limit or a shortage');
  t = L.reverse(t, limit.entry.id, { now: NOW }).state;
  t = L.reverse(t, shortage.entry.id, { now: NOW }).state;
  t = L.reverse(t, link.entry.id, { now: NOW }).state;
  assert.equal(L.limitOf(t, cust(t, 'Suresh Jain')), null);
  assert.deepEqual(L.shortages(t), []);
  assert.deepEqual([...L.balances(t)], [...L.balances(s)]);
  // The newest limit wins.
  let u = L.record(s, L.quoteLimit(s, { customerId: cust(s, 'Anil Shinde'), amount: 10000 }), { now: at(1) }).state;
  u = L.record(u, L.quoteLimit(u, { customerId: cust(u, 'Anil Shinde'), amount: 20000 }), { now: at(2) }).state;
  assert.equal(L.limitOf(u, cust(u, 'Anil Shinde')), 20000);
});

test('replies exist in all three languages for every new key', () => {
  const keys = ['remind', 'nothingToRemind', 'khata', 'udhaarAge', 'ageTag', 'askLimit', 'limitSet', 'limitSaved', 'overLimit', 'noStock', 'changeDue', 'noteNoSale', 'notGiven',
    'notGivenOwes', 'udhaarGiven', 'topItemsFor', 'noSalesIn', 'profit', 'offerPayment', 'combo'];
  for (const lang of ['hi', 'mr', 'en']) for (const k of keys) assert.ok(replies(lang)[k] !== undefined, `${lang}.${k}`);
  assert.equal(replies('en').offerPayment('Suresh Jain', 800), 'Suresh Jain paid ₹800 by UPI. Put it on their khata?');
  assert.equal(replies('mr').combo([60, 90]), '60 + 90 मिळून 150 आले? हो म्हणा.');
});

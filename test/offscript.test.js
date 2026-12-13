// Sentences mentors tried off-script (judge simulation and Neon's review, 12 Dec).
// Each one used to save the wrong money, crash, or answer the wrong question.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { respond } from '../public/lib/dialog.js';
import { buildSampleState } from '../public/lib/seed.js';
import { Q, balanceOf, stockLevels, record, quoteSale } from '../public/lib/ledger.js';
import { parseBankSms } from '../public/lib/sms.js';
import { parsePaymentAlert } from '../public/lib/alerts.js';

const NOW = new Date(2026, 11, 13, 15, 0, 0);
const fresh = () => buildSampleState(NOW);
const cust = (s, name) => s.customers.find((c) => c.name === name).id;
const item = (s, key) => s.items.find((i) => i.key === key);

function talk(lines, state = fresh(), lang = 'hi') {
  let s = state;
  let pending = null;
  const said = [];
  for (const line of lines) {
    const out = respond(s, pending, line, { now: NOW, lang, lock: true });
    s = out.state;
    pending = out.pending;
    said.push(out.say);
  }
  return { state: s, pending, said, last: said[said.length - 1] };
}

test('"nahi, teen" after a read-back changes the quantity, not the money paid', () => {
  const t = talk(['Vikas ne do kilo cheeni li, cash', 'nahi, teen', 'haan']);
  assert.match(t.said[1], /चीनी 3 किलो। कुल 135, पूरे पैसे मिले/);
  assert.equal(balanceOf(t.state, cust(t.state, 'Vikas Pawar')), balanceOf(fresh(), cust(fresh(), 'Vikas Pawar')));
});

test('"nahi, 300" stays money: a big bare number is never a quantity', () => {
  const t = talk(['Sunita ne ek tel ka packet liya', 'udhaar', 'nahi, 200']);
  assert.match(t.last, /200 मिले, 50 उधार/);
});

test('"nahi, cash" and "nahi, udhaar" change how it was paid; a "haan" after "kya badalna hai" re-reads', () => {
  assert.match(talk(['Sunita ne do kilo cheeni li, udhaar', 'nahi, cash']).last, /पूरे पैसे मिले/);
  assert.match(talk(['Sunita ne do kilo cheeni li, cash', 'nahi, udhaar likho']).last, /पूरा उधार/);
  const t = talk(['Sunita ne do kilo cheeni li, udhaar', 'nahi', 'haan']);
  assert.equal(t.state.entries.length, fresh().entries.length, 'nothing saved');
  assert.match(t.last, /सही है/);
});

test('Anil is a customer, never the item "oil"', () => {
  const t = talk(['Anil ne 100 diye']);
  assert.match(t.last, /अनिल शिंदे ने 100 दिए/);
  assert.match(talk(['अनिल का कितना बाकी है']).last, /अनिल शिंदे का/);
});

test('udhaar with no goods is added, never subtracted as a payment', () => {
  const s = fresh();
  const sunita = cust(s, 'Sunita Deshmukh');
  const t = talk(['Sunita ka 50 rupaye udhaar likh do', 'haan'], s);
  assert.match(t.said[0], /सुनीता देशमुख के खाते में 50 रुपये उधार/);
  assert.equal(balanceOf(t.state, sunita) - balanceOf(s, sunita), 5000);
});

test('zero rupees asks for the amount instead of crashing', () => {
  assert.match(talk(['Sunita ne 0 diye']).last, /कितने/);
});

test('a return is never saved as a sale or a payment, and a discount is never money paid', () => {
  const ret = talk(['Sunita ne do kilo cheeni wapas ki', 'haan']);
  assert.equal(ret.state.entries.length, fresh().entries.length, 'the refund question comes first');
  assert.match(ret.said[0], /उधार से घटाऊँ/);
  const t = talk(['Sunita ne ek tel ka packet liya, 20 rupaye discount, cash', 'haan']);
  const e = t.state.entries.at(-1);
  assert.deepEqual([e.type, e.subtotal, e.discount, e.total, e.paid, e.udhaar], ['sale', 25000, 2000, 23000, 23000, 0]);
});

test('"aadha diya" asks how much was paid instead of saving 50 paise', () => {
  assert.match(talk(['Sunita ne do kilo cheeni li, aadha diya baaki udhaar']).last, /कितने पैसे/);
});

test('a price said for the goods sets the total, not the money paid', () => {
  const t = talk(['Sunita ne ek kilo atta liya 40 rupaye mein, udhaar']);
  assert.match(t.last, /कुल 40, पूरा उधार/);
});

test('"Add 5 kg tea" is stock coming in', () => {
  const t = talk(['Add 5 kg tea', 'yes'], fresh(), 'en');
  const s = fresh();
  const chai = item(s, 'chai');
  assert.equal(stockLevels(t.state).get(chai.id) - stockLevels(s).get(chai.id), 5 * Q);
});

test('spoken numbers: Hindi 21-99, English "twenty five", Marathi अढीच and "पांच सो"', () => {
  assert.match(talk(['Ramesh Gupta ne pachattar rupaye diye']).last, /75 दिए/);
  assert.match(talk(['Suresh ne bayalis rupaye diye']).last, /42 दिए/);
  assert.match(talk(['Suresh paid twenty five rupees'], fresh(), 'en').last, /₹25/);
  assert.match(talk(['सुरेश ने पांच सो दिया']).last, /500 दिए/);
  assert.match(talk(['सुनीताने अढीच किलो साखर घेतली, उधार'], fresh(), 'mr').last, /अडीच किलो. एकूण 112.50/);
  assert.doesNotMatch(talk(['did Suresh pay'], fresh(), 'en').last, /1.5/);
});

test('"X ka hisaab" gives the balance; payment truth can be asked by voice', () => {
  assert.match(talk(['Ramesh Gupta ka hisaab']).last, /रमेश गुप्ता का .* बाकी/);
  let s = fresh();
  s = record(s, quoteSale(s, { customerId: cust(s, 'Sunita Deshmukh'), lines: [{ itemId: item(s, 'tel').id, q: Q }], paid: 'all', via: 'upi' }), { now: NOW }).state;
  assert.match(talk(['kiska paisa nahi aaya'], s).last, /1 UPI अभी नहीं आए: सुनीता देशमुख 250/);
  assert.match(talk(['aaj kitna UPI aaya'], s).last, /250 रुपये के 1 UPI अभी नहीं दिखे/);
  assert.equal(respond(s, null, 'bank check karo', { now: NOW, lang: 'hi' }).action, 'bank_check');
  const arrived = talk(['PhonePe se 250 aaye'], s);
  assert.match(arrived.last, /सुनीता देशमुख के 250 रुपये आ गए/);
  assert.match(talk(['aaj ka hisaab batao'], s).last, /UPI 250/);
});

test('hello and "what can you do" get examples, not "didn\'t understand"', () => {
  assert.match(talk(['hello']).last, /बोलिए जैसे/);
  assert.match(talk(['tum kya kya kar sakte ho']).last, /बोलिए जैसे/);
});

test('payment text: a debit SMS that also says "credited to" is not money in; name-first alerts keep the payer', () => {
  assert.equal(parseBankSms('Rs.250.00 debited from A/c XX1234 and credited to VPA shop@okaxis UPI Ref 1234567'), null);
  assert.equal(parsePaymentAlert({ app: 'com.google.android.apps.nbu.paisa.merchant', text: 'Sunita Deshmukh paid you ₹250' }).payer, 'Sunita Deshmukh');
  assert.equal(parseBankSms('Rs.250 credited to A/c XX1234 from A/c XX9999 UPI Ref 1234567').payer, null);
});

test('round 2 of fixes: price is not a quantity, "kam" is a discount, rupees-worth, stock warning', () => {
  assert.match(talk(['Vikas ne do kilo cheeni li, cash', 'nahi, price 50 hai']).last, /चीनी 2 किलो/);
  assert.match(talk(['Sunita ne do kilo cheeni li, 10 rupaye kam, udhaar']).last, /छूट/);
  assert.match(talk(['सुनीता ने ढाई सौ का तेल लिया, उधार']).last, /तेल 1 पैकेट। कुल 250, पूरा उधार/);
  assert.match(talk(['Sunita ne do kilo cheeni li, kuch nahi diya']).last, /पूरा उधार/);
  assert.match(talk(['Vikas ne paanch kilo atta liya cash']).last, /^ध्यान दें, स्टॉक में आटा 4 किलो ही है।/);
  assert.match(talk(['what can you do'], fresh(), 'en').last, /^Try:/);
});

test('"nahi, price 50 hai" changes the rate on the card, never the money paid', () => {
  assert.match(talk(['Vikas ne do kilo cheeni li, cash', 'nahi, price 50 hai']).last, /चीनी 2 किलो। कुल 100, पूरे पैसे मिले/);
});

test('a new request while a read-back waits starts fresh, never edits the unsaved card', () => {
  const s = fresh();
  const anil = cust(s, 'Anil Shinde');
  const sunita = cust(s, 'Sunita Deshmukh');
  const t = talk(['Anil ne 100 diye', 'nahi', 'Sunita ka 50 rupaye udhaar likh do', 'haan'], s);
  assert.match(t.said[2], /सुनीता देशमुख के खाते में 50 रुपये उधार/);
  assert.equal(balanceOf(t.state, sunita) - balanceOf(s, sunita), 5000);
  assert.equal(balanceOf(t.state, anil), balanceOf(s, anil));
  assert.match(talk(['Anil ne 100 diye', 'Sunita ka kitna baaki hai']).last, /सुनीता देशमुख का .* बाकी/);
  // Fixing the card still works.
  assert.match(talk(['Anil ne 100 diye', 'nahi, 150']).last, /अनिल शिंदे ने 150 दिए/);
});

test('"Sunita ka kitna?" is a balance question (moved from the Android app into the website)', () => {
  assert.match(talk(['Sunita ka kitna?']).last, /सुनीता देशमुख का .* बाकी/);
  assert.match(talk(['Sunita che kiti?'], fresh(), 'mr').last, /सुनीता देशमुख यांचे/);
});

test('udhaar added by voice shows in the entry list and in today\'s new udhaar', async () => {
  const { visibleEntries, dayStats } = await import('../public/lib/ledger.js');
  const s = fresh();
  const t = talk(['Sunita ka 50 rupaye udhaar likh do', 'haan'], s);
  assert.equal(visibleEntries(t.state, { limit: 1 })[0].entry.type, 'opening_balance');
  assert.equal(dayStats(t.state, NOW).newUdhaar - dayStats(s, NOW).newUdhaar, 5000);
});

test('re-run findings: discount while fixing a card, English "sold", "whose payment did not come"', () => {
  const t = talk(['Sunita ne do packet namak liya udhaar', 'nahi, 10 rupaye kam', 'haan']);
  assert.match(t.said[1], /छूट 10/);
  assert.match(t.last, /लिख दिया/);
  const e = t.state.entries.at(-1);
  assert.deepEqual([e.subtotal, e.discount, e.total, e.paid, e.udhaar], [5000, 1000, 4000, 0, 4000], 'the discount lowers the bill, it is not money paid');
  assert.match(talk(['Sold two Maggi to Vikas, UPI'], fresh(), 'en').last, /Maggi 2 packet/);
  assert.match(talk(['Sold 3 packets of biscuits to Vikas for cash'], fresh(), 'en').last, /Biscuit 3 packet/);
  assert.doesNotMatch(talk(['whose payment did not come'], fresh(), 'en').last, /didn't catch/);
});

test('mentor re-score findings: "mile" is not milk, "pichhle hafte" is not a correction, pay-all, Google Pay, kal deto', () => {
  assert.match(talk(['Meena se 450 mile']).last, /मीना जोशी ने 450 दिए/);
  const s = fresh();
  const t = talk(['Sunita didi ne pichhle hafte wala udhaar diya, 350'], s);
  assert.match(t.last, /सुनीता देशमुख ने 350 दिए/);
  assert.match(talk(['Suresh ne poora udhaar chuka diya']).last, /सुरेश जैन ने 800 दिए/);
  assert.match(talk(['Sunita ne do maggi liye, Google Pay se']).last, /\(UPI\)/);
  assert.match(talk(['Sunita ne do kilo cheeni li, kal deti hai'], s).last, /सही है|कितने पैसे/);
  assert.match(talk(['Sunita ne do kilo cheeni li, kal dega']).last, /पूरा उधार/);
});

test('Neon re-score findings: split tender, "50 udhaar baaki cash", per-customer undo, yesterday/week, profit', () => {
  assert.match(talk(['Sunita ne 2 kilo cheeni li, 50 udhaar baaki cash']).last, /कुल 90, 40 मिले, 50 उधार/);
  const split = talk(['Ramesh Gupta ko 2 kilo cheeni di, 50 PhonePe se aur 40 cash', 'haan']);
  assert.match(split.said[0], /UPI 50, नकद 40/);
  const se = split.state.entries.at(-1);
  assert.deepEqual([se.via, se.upiPaid, se.paid, se.udhaar], ['upi', 5000, 9000, 0]);
  // Meena's payment is the last entry; "Sunita ka pichla udhaar hata do" must find Sunita's.
  const s = fresh();
  const t = talk(['Sunita ka 50 rupaye udhaar likh do', 'haan', 'Meena ne 50 diye', 'haan', 'Sunita ka pichla udhaar hata do'], s);
  assert.match(t.last, /सुनीता देशमुख, 50/);
  assert.doesNotMatch(t.last, /मीना/);
  assert.match(talk(['kal kitna becha']).last, /^कल .* बिक्री हुई/);
  assert.match(talk(['is hafte ki bikri']).last, /^पिछले 7 दिन/);
  // Profit is answered for the sold items that have a purchase price, and says how many do not.
  assert.match(talk(['aaj ka profit kitna hua']).last, /आज करीब 51 रुपये का मुनाफ़ा हुआ.*3 बिके सामान का खरीद दाम नहीं लिखा/);
});

test('Neon re-score findings: SMS with a "debit fraud" footer is still a credit; alert payer from the title only', async () => {
  const { parseBankSms } = await import('../public/lib/sms.js');
  const { parsePaymentAlert } = await import('../public/lib/alerts.js');
  assert.equal(parseBankSms('Rs.120 credited to A/c XX1234 by UPI Ref 123456789. Not you? To report debit fraud call 1800').amount, 12000);
  assert.equal(parseBankSms('Rs.250.00 debited from A/c XX1234 and credited to VPA shop@okaxis'), null);
  assert.equal(parsePaymentAlert({ app: 'net.one97.paytm', title: 'Received ₹1 from Anish Kumar', text: 'Money added to your bank account' }).payer, 'Anish Kumar');
});

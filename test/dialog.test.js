import { test } from 'node:test';
import assert from 'node:assert/strict';
import { respond } from '../public/lib/dialog.js';
import { buildSampleState } from '../public/lib/seed.js';
import { Q, balanceOf, stockLevels, isReversed, lastCorrectable } from '../public/lib/ledger.js';

const NOW = new Date(2026, 10, 28, 15, 0, 0);
const fresh = () => buildSampleState(NOW);

// Say each line in turn, like a shopkeeper would. Returns every reply and the final shop.
function talk(lines, state = fresh(), lang = 'hi') {
  let pending = null;
  const said = [];
  let last;
  for (const line of lines) {
    last = respond(state, pending, line, { now: NOW, lang });
    state = last.state;
    pending = last.pending;
    said.push(last.say);
  }
  return { state, pending, said, last };
}

const owes = (state, name) => balanceOf(state, state.customers.find((c) => c.name === name).id) / 100;
const stock = (state, key) => stockLevels(state).get(state.items.find((i) => i.key === key).id) / Q;

test('two Rameshes: asks which, reads back 340/300/40, saves only after haan', () => {
  const t = talk(['Ramesh ne do kilo cheeni aur ek tel ka packet liya, 300 diye, baaki udhaar likho', 'Gupta']);
  assert.equal(t.said[0], 'रमेश गुप्ता या रमेश यादव?');
  assert.equal(t.said[1], 'रमेश गुप्ता: चीनी 2 किलो, तेल 1 पैकेट। कुल 340, 300 मिले, 40 उधार। सही है?');
  assert.equal(owes(t.state, 'Ramesh Gupta'), 120, 'nothing saved before haan');

  const done = talk(['Ramesh ne do kilo cheeni aur ek tel ka packet liya, 300 diye, baaki udhaar likho', 'Gupta', 'haan']);
  assert.equal(done.said[2], 'लिख दिया। रमेश गुप्ता का 160 रुपये बाकी है।');
});

test('full flow saves: Gupta 120 -> 160, cheeni 40 -> 38, tel 12 -> 11', () => {
  const t = talk(['Ramesh ne do kilo cheeni aur ek tel ka packet liya, 300 diye, baaki udhaar likho', 'Gupta', 'haan']);
  assert.equal(t.pending, null);
  assert.equal(owes(t.state, 'Ramesh Gupta'), 160);
  assert.equal(stock(t.state, 'cheeni'), 38);
  assert.equal(stock(t.state, 'tel'), 11);
});

test('"pichla galat hai, teen kilo tha" after the sale: 385 total, Gupta owes 205', () => {
  const sold = talk(['Ramesh ne do kilo cheeni aur ek tel ka packet liya, 300 diye, baaki udhaar likho', 'Gupta', 'haan']);
  const original = lastCorrectable(sold.state).id;
  const t = talk(['Pichla galat hai, teen kilo tha', 'haan'], sold.state);
  assert.equal(t.said[0], 'पिछली एंट्री हटाकर नई लिखूँ: रमेश गुप्ता: चीनी 3 किलो, तेल 1 पैकेट। कुल 385, 300 मिले, 85 उधार। सही है?');
  assert.equal(owes(t.state, 'Ramesh Gupta'), 205);
  assert.equal(stock(t.state, 'cheeni'), 37);
  assert.ok(isReversed(t.state, original));
});

test('Marathi sale gets a Marathi read-back; "ho" saves it', () => {
  const t = talk(['Sunilne teen litre doodh ghetla, paise nantar deil', 'ho']);
  assert.match(t.said[0], /दूध 3 लिटर/);
  assert.match(t.said[0], /पूर्ण उधारी/);
  assert.match(t.said[0], /बरोबर आहे का\?/);
  assert.equal(owes(t.state, 'Sunil Patil'), 180);
  assert.equal(stock(t.state, 'doodh'), 17);
});

test('aadha kilo dal + paav kilo chai, sab udhaar -> 170, Sunita 350 -> 520', () => {
  const t = talk(['Sunita ko aadha kilo dal aur paav kilo chai patti, sab udhaar', 'haan']);
  assert.match(t.said[0], /आधा किलो/);
  assert.match(t.said[0], /पाव किलो/);
  assert.match(t.said[0], /कुल 170/);
  assert.equal(owes(t.state, 'Sunita Deshmukh'), 520);
});

test('questions are answered straight away and change nothing', () => {
  const before = fresh();
  for (const [q, expected] of [
    ['Sunita ka kitna baaki hai?', /सुनीता देशमुख का 350 रुपये बाकी है/],
    ['Aaj kitna becha?', /562/],
    ['Kaunsa maal khatam hone wala hai?', /आटा 4 किलो, नमक 3 पैकेट|नमक 3 पैकेट, आटा 4 किलो/],
    ['Kiska sabse zyada udhaar baaki hai?', /सुरेश जैन का है, 800/],
    ['Kya mangwana hai?', /मंगवा लीजिए/],
    ['cheeni ka daam kya hai', /चीनी 45 रुपये किलो/],
    ['How much does Sunita owe?', /Sunita Deshmukh owes ₹350/],
  ]) {
    const t = talk([q], before);
    assert.match(t.said[0], expected, q);
    assert.equal(t.pending, null, q);
    assert.equal(t.state.entries.length, before.entries.length, q);
  }
});

test('stock questions are answered aloud and open the Stock tab', () => {
  const before = fresh();
  for (const [q, expected, lang] of [
    ['cheeni kitni bachi hai', 'स्टॉक में चीनी 40 किलो है।', 'hi'],
    ['atta kitna bacha hai', 'स्टॉक में आटा 4 किलो है। कम है, मंगवा लीजिए।', 'hi'],
    ['How much sugar is left?', '40 kg of Sugar left.', 'en'],
    ['What available in the stocks right now', '15 items in stock. Running low: Atta 4 kg, Salt 3 packets. The full list is on screen.', 'en'],
    ['Is milk available?', '20 litres of Milk left.', 'en'],
    ['stock batao', '15 तरह का सामान है। कम है: आटा 4 किलो, नमक 3 पैकेट। पूरी सूची स्क्रीन पर है।', 'hi'],
  ]) {
    const t = talk([q], before, lang);
    assert.equal(t.said[0], expected, q);
    assert.equal(t.pending, null, q);
    assert.deepEqual(t.last.show, { view: 'stock' }, q);
    assert.equal(t.state.entries.length, before.entries.length, q);
  }
});

test('who owes money: the exact Marathi sentence gets a Marathi list, no card', () => {
  const t = talk(['किती ग्राहक पैसे द्यायचे बाकी आहेत नाव संगीताचे'], fresh(), 'mr');
  assert.equal(t.said[0], '6 ग्राहकांचे पैसे बाकी आहेत: सुरेश जैन 800 (9 दिवस), मीना जोशी 40 (8 दिवस), सुनीता देशमुख 350 (7 दिवस), रमेश यादव 500 (6 दिवस), रमेश गुप्ता 120 (5 दिवस), अनिल शिंदे 301 (4 दिवस). एकूण 2,111.');
  assert.equal(t.pending, null);
  assert.deepEqual(t.last.show, { view: 'customers' });
});

test('who owes money in English', () => {
  const t = talk(['Who owes money?'], fresh(), 'en');
  assert.match(t.said[0], /^6 customers owe money: Suresh Jain ₹800 \(9d\), Meena Joshi ₹40 \(8d\), Sunita Deshmukh ₹350 \(7d\)/);
  assert.match(t.said[0], /Total ₹2,111\.$/);
});

test('"whose?" answered with "everyone" gives the whole list', () => {
  const t = talk(['kitna baaki hai?', 'sabka']);
  assert.equal(t.said[0], 'किसका?');
  assert.match(t.said[1], /^6 ग्राहकों का उधार बाकी है: सुरेश जैन 800/);
  assert.equal(t.pending, null);
});

test('a question never ends in a save card, even after two unclear answers', () => {
  const t = talk(['kitna baaki hai?', 'arre', 'pata nahi'], fresh(), 'hi');
  assert.equal(t.pending, null);
  assert.notEqual(t.last.card, true);
  assert.equal(t.said[2], 'समझ नहीं आया, फिर से बोलिए।');
});

test('"नावे सांगा" with Marathi chosen gets a Marathi reply', () => {
  const t = talk(['नावे सांगा'], fresh(), 'mr');
  assert.equal(t.said[0], 'समजले नाही, पुन्हा सांगा.');
});

test('"Ramesh ne 200 diye": asks which, then Yadav 500 -> 300', () => {
  const t = talk(['Ramesh ne 200 diye', 'Yadav', 'haan']);
  assert.match(t.said[0], /\?$/);
  assert.match(t.said[1], /300 बाकी रहेगा/);
  assert.equal(owes(t.state, 'Ramesh Yadav'), 300);
  assert.equal(owes(t.state, 'Ramesh Gupta'), 120);
});

test('paying more than owed is read back as an advance', () => {
  const t = talk(['Ramesh Gupta ne 200 diye']);
  assert.match(t.said[0], /120 ही बाकी था, 80 एडवांस/);
});

test('Suresh pays 500: 800 -> 300', () => {
  const t = talk(['Suresh ne apna 500 rupaye ka udhaar chuka diya', 'haan']);
  assert.equal(owes(t.state, 'Suresh Jain'), 300);
});

test('stock in: 20 kg cheeni arrives for 800, stock 40 -> 60, price unchanged', () => {
  const t = talk(['Bees kilo cheeni aayi, 800 rupaye ki', 'haan']);
  assert.match(t.said[0], /माल आया: चीनी 20 किलो, 800 रुपये का/);
  assert.equal(stock(t.state, 'cheeni'), 60);
  assert.equal(t.state.items.find((i) => i.key === 'cheeni').price, 4500);
});

test('Hindi replies never depend on item gender: cheeni (f) and tel (m) read the same way', () => {
  assert.equal(talk(['Sunita ko cheeni, sab udhaar'], fresh()).said[0], 'चीनी कितने किलो?');
  assert.equal(talk(['Sunita ko tel, sab udhaar'], fresh()).said[0], 'तेल कितने पैकेट?');
  assert.equal(talk(['Kaunsa maal khatam hone wala hai?']).said[0], 'इनका स्टॉक कम है: आटा 4 किलो, नमक 3 पैकेट।');
  assert.match(talk(['Aaj sabse zyada kya bika?']).said[0], /^आज सबसे ज़्यादा बिकने वाला सामान: \S.*, [\d,]+ रुपये का।$/);
});

test('a misheard name is fixed at the read-back: Meena -> Mehta (new), Sunita, or which Ramesh', () => {
  const t = talk(['Meena ne do kilo cheeni li, udhaar', 'nahi, Mehta', 'haan']);
  assert.match(t.said[1], /^Mehta नए ग्राहक हैं/);
  assert.equal(owes(t.state, 'Mehta'), 90);
  assert.equal(owes(t.state, 'Meena Joshi'), 40, 'Meena is untouched');
  assert.match(talk(['Meena ne do kilo cheeni li, udhaar', 'Mehta']).said[1], /^Mehta नए ग्राहक हैं/);
  assert.match(talk(['Meena ne do kilo cheeni li, udhaar', 'nahi', 'Mehta ne liya']).said[2], /^Mehta नए ग्राहक हैं/);
  assert.match(talk(['मीना ने दो किलो चीनी ली, उधार', 'नहीं, मेहता']).said[1], /^मेहता नए ग्राहक हैं/);
  assert.match(talk(['Meena ne do kilo cheeni li, udhaar', 'nahi, Sunita ke naam']).said[1], /^सुनीता देशमुख: चीनी 2 किलो/);
  assert.equal(talk(['Meena ne do kilo cheeni li, udhaar', 'nahi, Ramesh']).said[1], 'रमेश गुप्ता या रमेश यादव?');
  assert.match(talk(['Meena ne do kilo cheeni li, udhaar', 'nahi, teen kilo']).said[1], /^मीना जोशी: चीनी 3 किलो/);
});

test('new customer Imran: offered, created only after haan', () => {
  const t = talk(['Imran ne ek kilo atta liya, udhaar']);
  assert.match(t.said[0], /Imran नए ग्राहक हैं/);
  assert.equal(t.state.customers.some((c) => c.name === 'Imran'), false, 'not created before haan');
  const done = talk(['Imran ne ek kilo atta liya, udhaar', 'haan']);
  assert.equal(owes(done.state, 'Imran'), 45);
  assert.equal(stock(done.state, 'atta'), 3);
});

test('a new customer said in Devanagari keeps the Devanagari name', () => {
  const t = talk(['इमरान ने एक किलो आटा लिया, उधार', 'हाँ']);
  assert.match(t.said[0], /^इमरान नए ग्राहक हैं/);
  assert.equal(t.said[1], 'लिख दिया। इमरान का 45 रुपये बाकी है।');
  const imran = t.state.customers.find((c) => c.nameLocal === 'इमरान');
  assert.ok(imran, 'saved with its Devanagari name');
  assert.equal(imran.name, 'Imran', 'and a Latin name for matching and English');
});

test('Marathi and English replies use names in their own script', () => {
  assert.equal(talk(['Sunitache kiti baki ahe?'], fresh(), 'mr').said[0], 'सुनीता देशमुख यांचे 350 रुपये बाकी आहेत.');
  assert.equal(talk(['How much does Sunita owe?'], fresh(), 'en').said[0], 'Sunita Deshmukh owes ₹350.');
});

test('"Ek kilo" asks which item; no customer and no way of paying said: the way is left to choose later', () => {
  const t = talk(['Ek kilo', 'cheeni', 'haan']);
  assert.equal(t.said[0], 'कौन सा सामान?');
  assert.match(t.said[1], /चीनी 1 किलो/);
  assert.match(t.said[1], /पैसे कैसे दिए, बाद में चुन सकते हैं/);
  assert.doesNotMatch(t.said[1], /नकद/);
  assert.equal(stock(t.state, 'cheeni'), 39);
});

test('no payment said for a named customer: asks, then uses the answer', () => {
  const t = talk(['Ramesh Yadav ne do kilo chawal liya', 'sau rupaye', 'haan']);
  assert.equal(t.said[0], 'कितने पैसे दिए?');
  assert.match(t.said[1], /120, 100 मिले, 20 उधार/);
  assert.equal(owes(t.state, 'Ramesh Yadav'), 520);
});

test('"nahi, teen kilo" during the read-back updates and reads back again', () => {
  const t = talk(['Vikas ne do kilo cheeni li, cash', 'nahi, teen kilo', 'haan']);
  assert.match(t.said[0], /कुल 90/);
  assert.match(t.said[1], /चीनी 3 किलो/);
  assert.match(t.said[1], /कुल 135/);
  assert.equal(stock(t.state, 'cheeni'), 37);
});

test('"nahi" asks what to change; a second "nahi" cancels and saves nothing', () => {
  const before = fresh();
  const t = talk(['Vikas ne do kilo cheeni li, cash', 'nahi', 'nahi'], before);
  assert.match(t.said[1], /क्या बदलना है/);
  assert.equal(t.said[2], 'ठीक है, नहीं लिखा।');
  assert.equal(t.state.entries.length, before.entries.length);
});

test('"cancel" in the middle of a question stops cleanly', () => {
  const t = talk(['Ramesh ne 200 diye', 'cancel']);
  assert.equal(t.pending, null);
  assert.ok(t.last.cancelled);
});

test('paid more than the bill: asks again instead of guessing', () => {
  const t = talk(['Vikas ne ek kilo cheeni li, 100 diye', '45', 'haan']);
  assert.match(t.said[0], /100 बोले, पर बिल 45 का है/);
  assert.match(t.said[1], /पूरे पैसे मिले/);
  assert.equal(owes(t.state, 'Vikas Pawar'), 0);
});

test('after two unanswered questions it stops asking and shows the card', () => {
  const t = talk(['Ramesh ne 200 diye', 'pata nahi', 'kuch bhi']);
  assert.equal(t.pending.kind, 'confirm');
  assert.equal(t.pending.card, true);
  assert.equal(t.pending.draft, null);
  assert.match(t.said[2], /कार्ड/);
});

test('no answer to "sahi hai?": asks once more, then keeps it unsaved on screen', () => {
  const before = fresh();
  const t = talk(['Vikas ne do kilo cheeni li, cash', 'hmm kya', 'arre'], before);
  assert.match(t.said[1], /हाँ या नहीं/);
  assert.match(t.said[2], /अभी लिखी नहीं/);
  assert.equal(t.pending.idle, true);
  assert.equal(t.state.entries.length, before.entries.length);
});

test('remove the last entry: "pichla wala cancel karo" then haan', () => {
  const s = fresh();
  const last = lastCorrectable(s).id;
  const t = talk(['pichla wala hatao', 'haan'], s);
  assert.match(t.said[0], /हटा दूँ\?/);
  assert.ok(isReversed(t.state, last));
});

test('an unknown item is named, never guessed', () => {
  const t = talk(['Ramesh Gupta ne do kilo chironji liya, udhaar']);
  assert.equal(t.said[0], '"chironji" नया सामान है। एक किलो का दाम कितना रखें?', 'asks the price, never guesses one');
  assert.equal(t.state.items.some((i) => i.key === 'chironji'), false, 'nothing added yet');
});

test('noise saves nothing', () => {
  const before = fresh();
  const t = talk(['uh uh'], before);
  assert.equal(t.said[0], 'समझ नहीं आया, फिर से बोलिए।');
  assert.equal(t.state.entries.length, before.entries.length);
});

test('English UI: a bare name and number replies in English', () => {
  const t = talk(['Suresh 500 paid'], fresh(), 'en');
  assert.match(t.said[0], /Suresh Jain paid ₹500/);
});

test('"Add new stock" with no item asks which item and how much, then reads it back', () => {
  const t = talk(['Add new stocks', '20 kg sugar, 800 rupees', 'yes'], fresh(), 'en');
  assert.equal(t.said[0], 'Which item, and how much came? For example: "20 kg sugar"');
  assert.equal(t.said[1], 'Sugar 20 kg arrived, for ₹800. Correct?');
  assert.equal(stock(t.state, 'cheeni'), 60, 'sugar 40 -> 60');
  assert.match(talk(['naya maal aaya']).said[0], /^कौन सा माल कितना आया\?/);
  assert.match(talk(['नवीन माल आला'], fresh(), 'mr').said[0], /^कोणता माल किती आला\?/);
  assert.match(talk(['kya maal aaya?']).said[0], /^15 तरह का सामान है/, 'a question about stock is still answered');
});

test('a new item is added by voice: its price is asked, and it is saved with the entry after haan', () => {
  const t = talk(['50 kilo gehu aaya', '32', 'haan']);
  assert.equal(t.said[0], '"गेहूँ" नया सामान है। एक किलो का दाम कितना रखें?');
  assert.equal(t.said[1], 'गेहूँ नया सामान है, ₹32 किलो के दाम पर सूची में जोड़ूँगा। माल आया: गेहूँ 50 किलो। सही है?');
  const wheat = t.state.items.find((i) => i.key === 'gehu');
  assert.deepEqual([wheat.names.mr, wheat.names.en, wheat.unit, wheat.price], ['गहू', 'Wheat', 'kg', 3200]);
  assert.equal(stock(t.state, 'gehu'), 50);
  assert.equal(talk(['50 kilo gehu aaya', '32']).state.items.some((i) => i.key === 'gehu'), false, 'nothing added before haan');

  const sale = talk(['Ramesh Gupta ne do kilo chironji liya, udhaar', '800', 'haan']);
  assert.match(sale.said[1], /^Chironji नया सामान है, ₹800 किलो के दाम पर सूची में जोड़ूँगा। रमेश गुप्ता: Chironji 2 किलो। कुल 1,600, पूरा उधार। सही है\?$/);
  assert.equal(owes(sale.state, 'Ramesh Gupta'), 120 + 1600);

  const marathi = talk(['पन्नास किलो गहू आला', '32', 'हो'], fresh(), 'mr');
  assert.equal(marathi.said[0], '"गहू" नवीन माल आहे. एका किलोची किंमत किती ठेवायची?');
  assert.equal(stock(marathi.state, 'gehu'), 50);
});

test('purchase price and margin, by voice, in three languages', () => {
  assert.equal(talk(['cheeni kitne mein kharidi thi']).said[0], 'पिछली खरीद (Sharma Traders से): चीनी ₹39 किलो। बिक्री का दाम ₹45, यानी ₹6 किलो का मुनाफ़ा।');
  assert.equal(talk(['चीनी पर कितना मुनाफ़ा है?']).said[0], 'पिछली खरीद (Sharma Traders से): चीनी ₹39 किलो। बिक्री का दाम ₹45, यानी ₹6 किलो का मुनाफ़ा।');
  assert.equal(talk(['साखरेची खरेदी किंमत किती?'], fresh(), 'mr').said[0], 'मागील खरेदी (Sharma Traders कडून): साखर ₹39 प्रति किलो. विक्री किंमत ₹45, म्हणजे ₹6 प्रति किलो नफा.');
  assert.equal(talk(['What is the purchase price of oil?'], fresh(), 'en').said[0], 'Last bought from Gupta Agency: Oil (1 L) at ₹225 per packet. Selling price ₹250, so ₹25 per packet profit.');
  assert.match(talk(['atta kitne mein kharida tha']).said[0], /^आटा: खरीद का दाम अभी लिखा नहीं है। बिक्री का दाम ₹45 किलो।/);
  const t = talk(['cheeni kitne mein kharidi thi']);
  assert.equal(t.state.entries.length, fresh().entries.length, 'a question saves nothing');
});

test('changing a price by voice: read back, then only new sales use it', () => {
  const t = talk(['cheeni ka daam 48 karo', 'haan']);
  assert.equal(t.said[0], 'नया दाम: चीनी ₹48 किलो (अभी ₹45)। सही है?');
  assert.equal(t.said[1], 'दाम बदल दिया। चीनी अब ₹48 किलो।');
  const sugar = t.state.items.find((i) => i.key === 'cheeni');
  assert.equal(sugar.price, 4800);
  const oldSale = t.state.entries.find((e) => e.type === 'sale' && e.lines.some((l) => l.itemId === sugar.id));
  assert.equal(oldSale.lines.find((l) => l.itemId === sugar.id).unitPrice, 4500, 'past sales keep their price');
  assert.equal(talk(['cheeni ka daam 48 karo']).state.items.find((i) => i.key === 'cheeni').price, 4500, 'nothing changes before haan');
  assert.equal(talk(['Set the price of sugar to 48', 'yes'], fresh(), 'en').said[1], 'Price changed. Sugar is now ₹48 per kg.');
});

test('a shelf count is saved as an adjustment entry, never an edit', () => {
  const t = talk(['cheeni 30 kilo bachi hai', 'haan']);
  assert.equal(t.said[0], 'गिनती: चीनी 30 किलो। ऐप में 40 किलो था, 10 किलो कम लिखूँगा। सही है?');
  assert.equal(stock(t.state, 'cheeni'), 30);
  const adj = t.state.entries.at(-1);
  assert.deepEqual([adj.type, adj.q / Q, adj.counted / Q, adj.before / Q], ['stock_adjust', -10, 30, 40]);
  assert.equal(talk(['साखर 30 किलो शिल्लक आहे', 'हो'], fresh(), 'mr').said[0], 'मोजणी: साखर 30 किलो. ॲपमध्ये 40 किलो होते, 10 किलो कमी लिहितो. बरोबर आहे का?');
  assert.equal(stock(talk(['30 kg sugar left', 'yes'], fresh(), 'en').state, 'cheeni'), 30);
  assert.equal(talk(['cheeni 40 kilo bachi hai']).said[0], 'चीनी: ऐप में भी 40 किलो ही है। कुछ बदलना नहीं है।');
  assert.equal(talk(['cheeni kitni bachi hai']).said[0], 'स्टॉक में चीनी 40 किलो है।', 'the question still works');
});

test('supplier and expiry on a delivery (shopkeepers asked for both)', () => {
  const t = talk(['Sharma Traders se bees kilo cheeni aayi, 800 rupaye ki', 'haan']);
  assert.equal(t.said[0], 'माल आया: चीनी 20 किलो, 800 रुपये का, Sharma Traders से। सही है?');
  assert.equal(t.state.entries.at(-1).supplier, 'Sharma Traders');
  assert.equal(talk(['शर्मा कडून वीस किलो साखर आली'], fresh(), 'mr').said[0], 'माल आला: साखर 20 किलो, शर्मा कडून. बरोबर आहे का?');
  assert.equal(talk(['Received 20 kg sugar from Sharma Traders'], fresh(), 'en').said[0], 'Sugar 20 kg arrived from Sharma Traders. Correct?');
  assert.match(talk(['Ramesh Gupta se 200 aaye']).said[0], /^रमेश गुप्ता ने 200 दिए/, 'money from a customer is still a payment');
  // The sample shop's oil expires in 20 days.
  assert.match(talk(['kya expire hone wala hai?']).said[0], /^30 दिन में एक्सपायर: तेल /);
  assert.match(talk(['tel ki expiry kab hai?']).said[0], /^तेल: एक्सपायरी .* \(20 दिन बाकी\)।$/);
  assert.equal(talk(['atta ki expiry kab hai']).said[0], 'आटा: एक्सपायरी लिखी नहीं है।');
});

test('an empty khata: the first stock asks the price, and the item gets all its names', async () => {
  const { emptyState } = await import('../public/lib/ledger.js');
  const t = talk(['50 kilo cheeni, maal aaya', '45', 'haan'], emptyState());
  assert.equal(t.said[0], '"चीनी" नया सामान है। एक किलो का दाम कितना रखें?');
  const sugar = t.state.items.find((i) => i.key === 'cheeni');
  assert.deepEqual([sugar.names.mr, sugar.names.en, sugar.price], ['साखर', 'Sugar', 4500]);
  assert.equal(stock(t.state, 'cheeni'), 50);
  // Its other names now work in the same empty-started khata.
  assert.equal(talk(['साखरेचा भाव काय?'], t.state, 'mr').said[0], 'साखर 45 रुपये किलो आहे.');
  assert.match(talk(['cheeni ka daam kya hai'], emptyState()).said[0], /^चीनी अभी आपकी सामान सूची में नहीं है/);
});

test('a delivery is still a delivery when Chrome mishears "आई" (arrived)', () => {
  // The real phone transcript: "आई" came back as "ए आरएस".
  const t = talk(['शर्मा ट्रेडर्स से 20 किलो चीनी ए आरएस 800 रुपए की', 'haan']);
  assert.equal(t.said[0], 'माल आया: चीनी 20 किलो, 800 रुपये का, शर्मा ट्रेडर्स से। सही है?');
  assert.equal(t.state.customers.length, fresh().customers.length, 'no customer called ट्रेडर्स');
  assert.equal(stock(t.state, 'cheeni'), 60);
  assert.equal(t.state.entries.at(-1).supplier, 'शर्मा ट्रेडर्स');
  assert.match(talk(['Ramesh Gupta se 200 aaye']).said[0], /^रमेश गुप्ता ने 200 दिए/, 'money alone is still a payment');
});

test('English at the counter: "two kilos", "expiring", and Auto mode answers in English', () => {
  const t = talk(['Meena took two kilos of sugar, on credit', 'Yes'], fresh(), 'en');
  assert.equal(t.said[0], 'Meena Joshi: Sugar 2 kg. total ₹90, all on udhaar. Correct?');
  assert.equal(t.said[1], 'Saved. Meena Joshi owes ₹130.');
  assert.match(talk(['What is expiring soon?'], fresh(), 'en').said[0], /^Expiring within 30 days: Oil \(1 L\) /);
  // Auto mode (lang hi on screen, not locked): a clearly English sentence is answered in English.
  const out = respond(fresh(), null, 'Received 20 kg sugar from Sharma Traders', { now: NOW, lang: 'hi' });
  assert.deepEqual([out.lang, out.langSure, out.say], ['en', true, 'Sugar 20 kg arrived from Sharma Traders. Correct?']);
});

// ---------- finale: UPI is stored, not only read back ----------

test('"UPI se" sale is saved with via=upi and counted as UPI today', () => {
  const t = talk(['Do Maggi aur ek biscuit becha, UPI se', 'haan']);
  const last = t.state.entries[t.state.entries.length - 1];
  assert.equal(last.type, 'sale');
  assert.equal(last.via, 'upi');
});

test('"Sunita ne 100 PhonePe se diye" is a UPI payment', () => {
  const t = talk(['Sunita ne 100 PhonePe se diye', 'haan']);
  const last = t.state.entries[t.state.entries.length - 1];
  assert.equal(last.type, 'payment');
  assert.equal(last.via, 'upi');
});

test('"165 UPI" on a 250 bill is kept: asks whose udhaar, then 165 paid + 85 udhaar', () => {
  const t = talk(['Ek tel ka packet, 165 UPI', 'Sunita']);
  assert.equal(t.said[0], 'उधार किसके नाम लिखूँ?');
  assert.match(t.said[1], /कुल 250, 165 मिले, 85 उधार/);
});

test('two customers in one sentence: nothing saved, asks one at a time', () => {
  const t = talk(['Ramesh Gupta ne do Maggi liye aur Sunita ne ek tel ka packet liya, UPI se']);
  assert.equal(t.said[0], 'इसमें रमेश गुप्ता और सुनीता देशमुख के नाम आए। एक-एक करके बोलिए।');
  assert.equal(t.pending, null);
  assert.equal(t.state.entries.length, fresh().entries.length);
});

test('one customer named twice ("Ramesh Gupta ... Ramesh") is still one person', () => {
  const t = talk(['Ramesh Gupta ne do Maggi liye, Ramesh ka udhaar']);
  assert.doesNotMatch(t.said[0], /एक-एक/);
});

// ---------- discount, split tender, returns ----------

import { refresh, commit } from '../public/lib/dialog.js';

const last = (state) => state.entries.at(-1);

test('discount: the read-back says it, "haan" saves the net total, paid and udhaar follow it', () => {
  const t = talk(['Sunita ne 2 kilo chawal liya, 10 rupaye kam kar do, udhaar']);
  assert.match(t.said[0], /बिल 120, छूट 10, कुल 110, पूरा उधार/);
  assert.equal(t.last.pending.req.discount, 1000);
  assert.equal(t.last.pending.draft.subtotal, 12000);
  assert.equal(t.last.pending.draft.discount, 1000);
  const done = talk(['Sunita ne 2 kilo chawal liya, 10 rupaye kam kar do, udhaar', 'haan']);
  assert.deepEqual([last(done.state).total, last(done.state).paid, last(done.state).udhaar], [11000, 0, 11000]);
  assert.equal(owes(done.state, 'Sunita Deshmukh') - owes(fresh(), 'Sunita Deshmukh'), 110);
  assert.equal(stock(done.state, 'chawal') - stock(fresh(), 'chawal'), -2);
});

test('discount follow-up on a pending card sets it; cash pays the net total; too big asks again', () => {
  const t = talk(['Sunita ne 2 kilo chawal liya, cash', '10 rupaye kam karo']);
  assert.equal(t.last.pending.req.discount, 1000);
  assert.match(t.said[1], /कुल 110, पूरे पैसे मिले/);
  const big = talk(['Sunita ne ek kilo cheeni li, cash', '500 rupaye kam karo']);
  assert.match(big.said[1], /छूट 500 है, पर बिल 45 का है/);
  const ok = talk(['Sunita ne ek kilo cheeni li, cash', '500 rupaye kam karo', '5']);
  assert.equal(ok.last.pending.draft.total, 4000);
  const word = talk(['Sunita ne ek kilo cheeni li, udhaar', 'discount do', '5', 'haan']);
  assert.equal(last(word.state).discount, 500);
});

test('discount on a payment card is refused, never turned into money', () => {
  const t = talk(['Suresh ne 100 diye', '10 rupaye kam']);
  assert.match(t.said[1], /छूट सिर्फ़ बिक्री/);
  assert.equal(t.last.pending.draft.amount, 10000);
});

test('split tender: UPI part and cash part, in either order, or "baaki cash"', () => {
  for (const [line, upi, paid] of [
    ['Ramesh Gupta ko 2 kilo cheeni di, 50 PhonePe se aur 40 cash', 5000, 9000],
    ['Ramesh Gupta ko 2 kilo cheeni di, 40 cash aur 50 UPI', 5000, 9000],
    ['Ramesh Gupta ko 2 kilo cheeni di, cash 40 aur UPI 50', 5000, 9000],
    ['Ramesh Gupta ko 2 kilo cheeni di, 50 UPI baaki cash', 5000, 9000],
    ['Ramesh Gupta ko 2 kilo cheeni di, 40 cash baaki UPI', 5000, 9000],
  ]) {
    const t = talk([line, 'haan']);
    const e = last(t.state);
    assert.deepEqual([e.via, e.upiPaid, e.paid, e.udhaar], ['upi', upi, paid, 0], line);
  }
  const t = talk(['Ramesh Gupta ko 2 kilo cheeni di, 50 PhonePe se aur 40 cash']);
  assert.match(t.said[0], /UPI 50, नकद 40/);
  assert.equal(t.last.pending.req.upiPaid, 5000);
  assert.equal(t.last.pending.draft.upiPaid, 5000);
});

test('split plus discount, edited by hand, is priced again by refresh()', () => {
  const t = talk(['Ramesh Gupta ko 2 kilo cheeni di, 50 PhonePe se aur 30 cash, 10 rupaye kam']);
  const d = t.last.pending.draft;
  assert.deepEqual([d.subtotal, d.discount, d.total, d.paid, d.upiPaid, d.udhaar], [9000, 1000, 8000, 8000, 5000, 0]);
  const req = { ...t.last.pending.req, discount: 2000, upiPaid: 4000, paidMode: 'all' };
  const r = refresh(t.state, { ...t.last.pending, req });
  assert.deepEqual([r.draft.total, r.draft.paid, r.draft.upiPaid], [7000, 7000, 4000]);
});

test('discount with no amount and one number: they took only that much', () => {
  const t = talk(['Sunita ne ek kilo cheeni li, chhoot de di, 40 hi liye', 'haan']);
  assert.deepEqual([last(t.state).discount, last(t.state).total, last(t.state).paid, last(t.state).udhaar], [500, 4000, 4000, 0]);
});

test('return: a named customer is asked once how to refund; udhaar lowers the balance and stock comes back', () => {
  const t = talk(['Sunita ne 1 kilo chawal wapas kiya']);
  assert.match(t.said[0], /उधार से घटाऊँ या पैसे लौटाए/);
  assert.equal(t.last.pending.req.intent, 'return');
  const done = talk(['Sunita ne 1 kilo chawal wapas kiya', 'udhaar se ghatao', 'haan']);
  assert.match(done.said[1], /60 रुपये/);
  assert.equal(done.said[1].includes('सही है'), true);
  const e = last(done.state);
  assert.deepEqual([e.type, e.amount, e.refund], ['return', 6000, 'udhaar']);
  assert.equal(owes(done.state, 'Sunita Deshmukh') - owes(fresh(), 'Sunita Deshmukh'), -60);
  assert.equal(stock(done.state, 'chawal') - stock(fresh(), 'chawal'), 1);
  assert.match(done.said[2], /लिख दिया/);
  // and it can be undone like any entry
  const undo = talk(['pichla wala hatao', 'haan'], done.state);
  assert.equal(owes(undo.state, 'Sunita Deshmukh'), owes(fresh(), 'Sunita Deshmukh'));
});

test('return: a walk-in is cash with no question; "paise wapas diye" says cash; English and Marathi replies', () => {
  const t = talk(['ek tel wapas aaya, paise wapas diye']);
  assert.equal(t.last.pending.draft.refund, 'cash');
  assert.equal(t.last.pending.draft.customerId, null);
  assert.match(t.said[0], /250 रुपये नकद लौटाए/);
  const cash = talk(['Sunita ne 2 kilo cheeni wapas ki, paise wapas diye', 'haan']);
  assert.equal(last(cash.state).refund, 'cash');
  assert.equal(owes(cash.state, 'Sunita Deshmukh'), owes(fresh(), 'Sunita Deshmukh'));
  const en = talk(['customer returned one packet of oil'], fresh(), 'en');
  assert.match(en.said[0], /returned, ₹250 given back in cash/);
  const mr = talk(['सुनीताने 2 किलो साखर परत केली, उधारीतून'], fresh(), 'mr');
  assert.match(mr.said[0], /परत/);
});

test('return: answering the card by voice fixes the quantity or the way of refund', () => {
  const t = talk(['Sunita ne 1 kilo cheeni wapas kiya, udhaar mein se', 'nahi, 2 kilo', 'nahi, cash']);
  assert.equal(t.last.pending.draft.amount, 9000);
  assert.equal(t.last.pending.req.refund, 'cash');
  assert.match(talk(['wapas kiya']).said[0], /सामान/);
});

test('a new return sentence while a sale card waits drops the card instead of editing it', () => {
  const t = talk(['Sunita ne ek kilo cheeni li, udhaar', 'Sunita ne ek kilo chawal wapas kiya']);
  assert.equal(t.last.pending.req.intent, 'return');
});

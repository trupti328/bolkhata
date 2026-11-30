import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUtterance, parseYesNo, pickCustomer, parseAmountAnswer, parseQuantityAnswer, parseItemAnswer } from '../public/lib/parser.js';
import { buildSampleState } from '../public/lib/seed.js';
import { transliterate, tidyName } from '../public/lib/text.js';

const state = buildSampleState(new Date(2026, 10, 28, 15, 0, 0));
const cid = (name) => state.customers.find((c) => c.name === name).id;
const iid = (key) => state.items.find((i) => i.key === key).id;
const RAMESHES = [cid('Ramesh Gupta'), cid('Ramesh Yadav')].sort();
const parse = (text) => parseUtterance(text, state);
const lineSummary = (r) => r.lines.map((l) => [l.itemId, l.q, l.amount]);

// ---- the six phrases from the Activity 2 prompt, in Latin and in Devanagari ----

for (const text of [
  'Ramesh ne do kilo cheeni aur ek tel ka packet liya, 300 diye, baaki udhaar likho.',
  'रमेश ने दो किलो चीनी और एक तेल का पैकेट लिया, 300 दिए, बाकी उधार लिखो',
  'रमेश ने 2 किलो चीनी और 1 तेल का पैकेट लिया ₹300 दिए बाकी उधार',
]) {
  test(`sale with part payment, two Rameshes -> asks which: ${text}`, () => {
    const r = parse(text);
    assert.equal(r.intent, 'sale');
    assert.deepEqual(lineSummary(r), [[iid('cheeni'), 2000, null], [iid('tel'), 1000, null]]);
    assert.equal(r.paidMode, 'amount');
    assert.equal(r.paid, 30000);
    assert.equal(r.customer.status, 'ambiguous');
    assert.deepEqual([...r.customer.ids].sort(), RAMESHES);
    assert.deepEqual(r.missing, ['customer_choice']);
    assert.equal(r.lang, 'hi');
  });
}

test('surname settles it: "Ramesh Gupta ne ..."', () => {
  const r = parse('Ramesh Gupta ne do kilo cheeni li, 100 diye');
  assert.deepEqual(r.customer, { status: 'matched', id: cid('Ramesh Gupta') });
  assert.deepEqual(r.missing, []);
});

for (const text of ['Sunilne teen litre doodh ghetla, paise nantar deil.', 'सुनीलने तीन लिटर दूध घेतला, पैसे नंतर देईल']) {
  test(`Marathi sale, full udhaar, replies in Marathi: ${text}`, () => {
    const r = parse(text);
    assert.equal(r.intent, 'sale');
    assert.deepEqual(r.customer, { status: 'matched', id: cid('Sunil Patil') });
    assert.deepEqual(lineSummary(r), [[iid('doodh'), 3000, null]]);
    assert.equal(r.paidMode, 'none');
    assert.equal(r.paid, 0);
    assert.equal(r.lang, 'mr');
  });
}

for (const text of ['Sunita ka kitna baaki hai?', 'सुनीता का कितना बाकी है?', 'Sunitache kiti baki ahe?']) {
  test(`balance question: ${text}`, () => {
    const r = parse(text);
    assert.equal(r.intent, 'ask_balance');
    assert.deepEqual(r.customer, { status: 'matched', id: cid('Sunita Deshmukh') });
  });
}

for (const text of ['Aaj kitna becha?', 'आज कितना बेचा?', 'aaj ki sale kitni hui', 'Aaj kiti vikri zali?']) {
  test(`today's sales: ${text}`, () => assert.equal(parse(text).intent, 'ask_today'));
}

for (const text of ['Kaunsa maal khatam hone wala hai?', 'कौनसा माल खत्म होने वाला है?', 'kya kam hai stock mein']) {
  test(`low stock: ${text}`, () => assert.equal(parse(text).intent, 'ask_low_stock'));
}

for (const text of ['Ramesh ne 200 diye', 'रमेश ने 200 दिए']) {
  test(`payment with two Rameshes asks which, saves nothing: ${text}`, () => {
    const r = parse(text);
    assert.equal(r.intent, 'payment');
    assert.equal(r.amount, 20000);
    assert.equal(r.customer.status, 'ambiguous');
    assert.deepEqual(r.missing, ['customer_choice']);
  });
}

// ---- the other things a shopkeeper says ----

test('payment: "Suresh ne apna 500 rupaye ka udhaar chuka diya"', () => {
  const r = parse('Suresh ne apna 500 rupaye ka udhaar chuka diya');
  assert.equal(r.intent, 'payment');
  assert.deepEqual(r.customer, { status: 'matched', id: cid('Suresh Jain') });
  assert.equal(r.amount, 50000);
});

test('payment in words: "Meena ne paanch sau rupaye diye"', () => {
  const r = parse('Meena ne paanch sau rupaye diye');
  assert.equal(r.intent, 'payment');
  assert.equal(r.amount, 50000);
});

test('stock in with cost: "Bees kilo cheeni aayi, 800 rupaye ki"', () => {
  const r = parse('Bees kilo cheeni aayi, 800 rupaye ki');
  assert.equal(r.intent, 'stock_in');
  assert.deepEqual(lineSummary(r), [[iid('cheeni'), 20000, null]]);
  assert.equal(r.cost, 80000);
});

test('halves and quarters: "Sunita ko aadha kilo dal aur paav kilo chai patti, sab udhaar"', () => {
  const r = parse('Sunita ko aadha kilo dal aur paav kilo chai patti, sab udhaar');
  assert.equal(r.intent, 'sale');
  assert.deepEqual(lineSummary(r), [[iid('dal'), 500, null], [iid('chai'), 250, null]]);
  assert.equal(r.paidMode, 'none');
});

test('dedh, dhai and grams: "dedh kilo atta, dhai kilo chawal aur 250 gram chai patti, cash"', () => {
  const r = parse('dedh kilo atta, dhai kilo chawal aur 250 gram chai patti, cash');
  assert.deepEqual(lineSummary(r), [[iid('atta'), 1500, null], [iid('chawal'), 2500, null], [iid('chai'), 250, null]]);
  assert.equal(r.paidMode, 'all');
});

test('a dozen eggs becomes 12 pieces', () => {
  const r = parse('ek darjan ande, cash');
  assert.deepEqual(lineSummary(r), [[iid('anda'), 12000, null]]);
});

test('buy by amount: "bees rupaye ki cheeni"', () => {
  const r = parse('bees rupaye ki cheeni');
  assert.deepEqual(lineSummary(r), [[iid('cheeni'), null, 2000]]);
});

test('item first, then quantity: "sakhar don kilo" (Marathi word order)', () => {
  const r = parse('sakhar don kilo');
  assert.deepEqual(lineSummary(r), [[iid('cheeni'), 2000, null]]);
});

test('new customer: "Imran ne ek kilo atta liya, udhaar"', () => {
  const r = parse('Imran ne ek kilo atta liya, udhaar');
  assert.deepEqual(r.customer, { status: 'new', name: 'Imran', local: '' });
  assert.equal(r.paidMode, 'none');
});

test('fix the last entry: "Pichla galat hai, teen kilo tha"', () => {
  const r = parse('Pichla galat hai, teen kilo tha');
  assert.equal(r.intent, 'correct_last');
  assert.equal(r.correction.lines[0].q, 3000);
  assert.equal(r.correction.remove, false);
});

test('cancel the last entry: "pichla wala cancel karo"', () => {
  const r = parse('pichla wala cancel karo');
  assert.equal(r.intent, 'correct_last');
  assert.equal(r.correction.remove, true);
});

for (const [text, intent] of [
  ['Kya mangwana hai?', 'ask_reorder'],
  ['Kiska sabse zyada udhaar baaki hai?', 'ask_top_debtor'],
  ['Sabse zyada kya bika?', 'ask_top_item'],
  ['Aaj ka hisaab batao', 'ask_day_summary'],
  ['cheeni ka daam kya hai', 'ask_price'],
]) {
  test(`question: ${text}`, () => assert.equal(parse(text).intent, intent));
}

// ---- how much is in stock (found in the first real voice test) ----

for (const [text, keys, lang] of [
  ['How much sugar is left?', ['cheeni'], 'en'],
  ['cheeni kitni bachi hai', ['cheeni'], 'hi'],
  ['चीनी कितनी बची है?', ['cheeni'], 'hi'],
  ['cheeni kitni baaki hai', ['cheeni'], 'hi'],
  ['sakhar kiti shillak ahe', ['cheeni'], 'mr'],
  ['cheeni aur tel kitna bacha hai', ['cheeni', 'tel'], 'hi'],
  ['Is milk available?', ['doodh'], 'en'],
]) {
  test(`stock of an item, never a sale: ${text}`, () => {
    const r = parse(text);
    assert.equal(r.intent, 'ask_stock');
    assert.deepEqual(r.lines.map((l) => l.itemId), keys.map(iid));
    assert.equal(r.lang, lang);
  });
}

for (const [text, lang] of [
  ['What available in the stocks right now', 'en'],
  ['Show me the stock', 'en'],
  ['stock batao', 'hi'],
  ['kya kya maal hai', 'hi'],
  ['माल कितना है', 'hi'],
]) {
  test(`whole stock: ${text}`, () => {
    const r = parse(text);
    assert.equal(r.intent, 'ask_stock');
    assert.deepEqual(r.lines, []);
    assert.equal(r.lang, lang);
  });
}

for (const [text, intent] of [
  ['What is running out?', 'ask_low_stock'],
  ['Which items are running low?', 'ask_low_stock'],
  ['How much did I sell today?', 'ask_today'],
  ['What should I order?', 'ask_reorder'],
  ['cheeni mangwana hai', 'ask_reorder'],
  ['Who owes the most?', 'ask_top_debtor'],
  ['What sold the most today?', 'ask_top_item'],
  ['How much does Ramesh Yadav owe?', 'ask_balance'],
]) {
  test(`English and everyday questions: ${text}`, () => assert.equal(parse(text).intent, intent));
}

// ---- who owes money (found in the second real voice test, Marathi) ----

for (const [text, lang] of [
  ['किती ग्राहक पैसे द्यायचे बाकी आहेत नाव संगीताचे', 'mr'], // exactly what Chrome heard, mishearing included
  ['कोणाकोणाचे पैसे बाकी आहेत?', 'mr'],
  ['Who owes money?', 'en'],
  ['Which customers owe money?', 'en'],
  ['kis kis ka udhaar baaki hai', 'hi'],
  ['udhaar walon ki list batao', 'hi'],
  ['kitne logon ka paisa baaki hai', 'hi'],
  ['sabka kitna baaki hai', 'hi'],
]) {
  test(`list of who owes: ${text}`, () => {
    const r = parse(text);
    assert.equal(r.intent, 'ask_debtors');
    assert.equal(r.lang, lang);
  });
}

test('one customer, or the biggest debtor, is still its own question', () => {
  assert.equal(parse('Sunita ka kitna baaki hai?').intent, 'ask_balance');
  assert.equal(parse('Which customer owes the most?').intent, 'ask_top_debtor');
  assert.equal(parse('kitna baaki hai?').intent, 'ask_balance');
});

test('Devanagari with no clear Hindi word is not assumed to be Hindi', () => {
  assert.equal(parse('नावे सांगा').lang, 'mr');
  assert.equal(parse('चीनी').langSure, false);
  assert.equal(parse('रमेश ने 200 दिए').lang, 'hi');
});

test('a stock question does not swallow real sales', () => {
  assert.equal(parse('Ramesh Gupta ne cheeni li').intent, 'sale');
  assert.equal(parse('cheeni do kilo, cash').intent, 'sale');
  assert.equal(parse('Ramesh Gupta bought 2 kg sugar and paid 50').intent, 'sale');
  assert.equal(parse('Sunita ka kitna baaki hai?').intent, 'ask_balance');
});

// ---- never guess ----

test('"Ek kilo." alone asks for the item and saves nothing', () => {
  const r = parse('Ek kilo.');
  assert.equal(r.intent, 'sale');
  assert.ok(r.missing.includes('item'));
});

test('unknown item is not guessed: "Ramesh Gupta ne do kilo kaju liya"', () => {
  const r = parse('Ramesh Gupta ne do kilo kaju liya');
  assert.deepEqual(r.lines, [{ itemId: null, spoken: 'kaju', q: 2000, unit: 'kg', amount: null }]);
  assert.ok(r.missing.includes('item'));
});

test('no quantity: asks how much', () => {
  const r = parse('Sunita ne cheeni li, udhaar');
  assert.ok(r.missing.includes('quantity'));
});

test('no payment said: asks how much was paid', () => {
  const r = parse('Ramesh Yadav ne do kilo chawal liya');
  assert.deepEqual(r.missing, ['paid']);
});

test('"saath" (60) and "saat" (7) are never confused', () => {
  assert.equal(parse('Sunita ne saath rupaye diye').amount, 6000);
  assert.equal(parse('Sunita ne saat rupaye diye').amount, 700);
});

test('"likh do" is not the number two', () => {
  const r = parse('Vikas ne ek kilo cheeni li, cash, likh do');
  assert.deepEqual(lineSummary(r), [[iid('cheeni'), 1000, null]]);
  assert.equal(r.paidMode, 'all');
});

for (const text of ['', 'hmm', 'the the uh', 'अरे भाई सुनो', 'pata nahi', 'पता नहीं', 'arre yaar']) {
  test(`noise is not understood and saves nothing: "${text}"`, () => assert.equal(parse(text).intent, 'unknown'));
}

// ---- spoken Marathi, written the way Chrome's mr-IN recognition writes it ----

test('a final ं on a bare consonant is the spoken Marathi "-a" ending; Hindi keeps its n', () => {
  assert.equal(transliterate('विकलं दिलं होतं घेतलं'), 'vikla dila hota ghetla');
  assert.equal(transliterate('में हैं नहीं'), 'men hain naheen');
});

test('Marathi hundreds said as one word', () => {
  for (const [text, rupees] of [['शंभर', 100], ['दीडशे', 150], ['अडीचशे', 250], ['साडेतीनशे', 350], ['साडे तीनशे', 350], ['पावणेचारशे', 375],
    ['पाचशे', 500], ['पाचशे पन्नास', 550], ['दोन हजार पाचशे', 2500]]) {
    assert.equal(parseAmountAnswer(text), rupees * 100, text);
  }
});

for (const text of ['सुरेशने पाचशे रुपये दिले', 'सुरेशने पाचशे रुपये दिलं']) {
  test(`Marathi payment: ${text}`, () => {
    const r = parse(text);
    assert.equal(r.intent, 'payment');
    assert.deepEqual(r.customer, { status: 'matched', id: cid('Suresh Jain') });
    assert.equal(r.amount, 50000);
  });
}

test('Marathi best seller, stock in and correction with spoken endings', () => {
  assert.equal(parse('आज सगळ्यात जास्त काय विकलं?').intent, 'ask_top_item');
  assert.equal(parse('वीस किलो साखर आली').intent, 'stock_in');
  assert.equal(parse('वीस किलो साखर आलं').intent, 'stock_in');
  assert.equal(parse('मागची नोंद चुकली, तीन किलो होती').intent, 'correct_last');
});

// ---- new customers, however the name is said ----

for (const text of ['Mehta bhai ne do kilo cheeni li, udhaar', 'Mehta aunty ne do kilo cheeni li udhaar', 'Mehta bought 2 kg sugar on credit',
  'मेहतांनी दोन किलो साखर घेतली, पैसे नंतर', 'मेहता यांनी दोन किलो साखर घेतली, पैसे नंतर']) {
  test(`new customer with a title, Marathi respect or an English verb: ${text}`, () => {
    const c = parse(text).customer;
    assert.equal(c?.status, 'new');
    assert.match(c.local || c.name, /^(Mehta|मेहता)$/);
  });
}

test('English said while the phone listens in Hindi: "Karina bought 5 L of oil"', () => {
  for (const text of ['Karina bought this, 5 L of oil, and this', 'करीना बॉट दिस, 5 लीटर ऑयल, एंड दिस']) {
    const r = parse(text);
    assert.equal(r.intent, 'sale', text);
    assert.equal(r.customer?.status, 'new', text);
    assert.match(r.customer.local || r.customer.name, /^(Karina|करीना)$/, text);
    assert.deepEqual(lineSummary(r), [[iid('tel'), 5000, null]], text);
  }
  assert.equal(parse('करीना बॉट दिस, 5 लीटर ऑयल').customer.name, 'Kareena', 'no stray "aa" at the end');
});

test('new names are tidied for English screens', () => {
  assert.equal(tidyName('kareenaa'), 'Kareena');
  assert.equal(tidyName('  ramesh   gupta '), 'Ramesh Gupta');
  assert.equal(tidyName('aarti'), 'Aarti', 'a long aa at the start is kept');
  assert.equal(tidyName('raajesh'), 'Rajesh');
  assert.equal(tidyName(transliterate('गांधी चौक')), 'Gandhi Chauk');
});

test('titles, respect words and pronouns are never a new name', () => {
  for (const t of ['Aunty ne do kilo cheeni li', 'She paid 200', 'यांनी दोन किलो साखर घेतली']) assert.notEqual(parse(t).customer?.status, 'new', t);
});

// ---- short answers inside a conversation ----

test('yes and no in Hindi, Marathi and English', () => {
  for (const t of ['haan', 'हाँ', 'theek hai', 'sahi hai', 'ho', 'barobar', 'हो बरोबर', 'yes', 'ok likh do']) assert.equal(parseYesNo(t).answer, 'yes', t);
  for (const t of ['nahi', 'नहीं', 'nako', 'galat hai', 'no']) assert.equal(parseYesNo(t).answer, 'no', t);
  assert.deepEqual(parseYesNo('nahi, teen kilo'), { answer: 'no', hasDetails: true });
});

test('choosing between the two Rameshes', () => {
  assert.equal(pickCustomer('Gupta', state, RAMESHES), cid('Ramesh Gupta'));
  assert.equal(pickCustomer('यादव', state, RAMESHES), cid('Ramesh Yadav'));
  assert.equal(pickCustomer('Station Road wale', state, RAMESHES), cid('Ramesh Yadav'));
  assert.equal(pickCustomer('pata nahi', state, RAMESHES), null);
});

test('amount answers', () => {
  assert.equal(parseAmountAnswer('300'), 30000);
  assert.equal(parseAmountAnswer('teen sau pachas'), 35000);
  assert.equal(parseAmountAnswer('dedh sau'), 15000);
  assert.equal(parseAmountAnswer('kuch nahi'), 0);
  assert.equal(parseAmountAnswer('sab udhaar'), 0);
  assert.equal(parseAmountAnswer('poore de diye'), 'all');
  assert.equal(parseAmountAnswer('likh do'), null);
});

test('quantity and item answers', () => {
  const cheeni = state.items.find((i) => i.key === 'cheeni');
  assert.equal(parseQuantityAnswer('do kilo', cheeni), 2000);
  assert.equal(parseQuantityAnswer('aadha', cheeni), 500);
  assert.equal(parseQuantityAnswer('500 gram', cheeni), 500);
  assert.equal(parseItemAnswer('चीनी', state), iid('cheeni'));
  assert.equal(parseItemAnswer('chai patti', state), iid('chai'));
  assert.equal(parseItemAnswer('kaju', state), null);
});

test('Marathi and Hindi case endings on items: साखरेचा, तेलाचे, डाळीची, दुधाचा', () => {
  assert.equal(parse('साखरेचा भाव काय?').intent, 'ask_price');
  assert.deepEqual(parse('साखरेचा भाव काय?').lines.map((l) => l.itemId), [iid('cheeni')]);
  assert.deepEqual(parse('तेलाचे किती शिल्लक आहे?').lines.map((l) => l.itemId), [iid('tel')]);
  assert.equal(parse('डाळीची खरेदी किंमत').intent, 'ask_cost');
  assert.equal(parse('कुणाचे किती बाकी आहेत?').intent, 'ask_debtors', 'kunache (whose) is never an item');
});

test('asking the price of wheat: in the list, not in it yet, and in many phrasings', async () => {
  const { findCommonItem } = await import('../public/lib/catalog.js');
  const { addItem } = await import('../public/lib/ledger.js');
  assert.equal(parse('wheat ka daam kya hai').intent, 'ask_not_in_list', 'sample shop has no wheat: say so');
  assert.equal(parse('What is the cost of wheat?').itemKey, 'gehu');
  const known = findCommonItem('wheat');
  const shop = addItem(state, { key: known.key, names: known.names, aliases: ['gehu'], unit: 'kg', price: 3200 }).state;
  const wheat = shop.items.find((i) => i.key === 'gehu').id;
  for (const text of ['What is the cost of wheat?', 'गेहूं कितने का है', 'How much is wheat?', 'गव्हाचा भाव काय', 'wheat ki keemat']) {
    const r = parseUtterance(text, shop);
    assert.equal(r.intent, 'ask_price', text);
    assert.deepEqual(r.lines.map((l) => l.itemId), [wheat], text);
  }
  assert.equal(parseUtterance('How much wheat is left?', shop).intent, 'ask_stock', 'how much is LEFT is still stock');
  assert.equal(parseUtterance('What is the purchase price of wheat?', shop).intent, 'ask_cost');
});

// Round 1 acceptance sentences that once went wrong.
import { respond as _respond } from '../public/lib/dialog.js';
import { buildSampleState as _seed } from '../public/lib/seed.js';
const _say = (lines) => { let s = _seed(new Date(2026, 10, 28, 15)), p = null, r; const out = []; for (const l of lines) { r = _respond(s, p, l, { now: new Date(2026, 10, 28, 15), lang: 'hi' }); s = r.state; p = r.pending; out.push(r.say); } return out; };

test('"UPI se" is how the walk-in paid, not a supplier or a customer', () => {
  const [first] = _say(['Do Maggi aur ek Parle-G becha, UPI se']);
  assert.equal(first, 'मैगी 2 पैकेट, बिस्किट 1 पैकेट। कुल 38, पूरे पैसे मिले (UPI)। सही है?');
});

test('"42 rupaye kilo" is a rate: 25 kg costs 1,050', () => {
  const [first] = _say(['Aaj 25 kilo cheeni aayi, 42 rupaye kilo']);
  assert.match(first, /चीनी 25 किलो, 1,050 रुपये का/);
});

test('"ek Dettol sabun" keeps the quantity across the brand word', () => {
  const [first] = _say(['Ek Dettol sabun becha']);
  assert.match(first, /साबुन 1 नग। कुल 40/);
});

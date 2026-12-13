// Neon's finale-day review (13 Dec): sentences and messages that saved wrong money or lost a name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { respond } from '../public/lib/dialog.js';
import { parseUtterance } from '../public/lib/parser.js';
import { buildSampleState } from '../public/lib/seed.js';
import { parsePaymentAlert } from '../public/lib/alerts.js';
import { parseBankSms } from '../public/lib/sms.js';
import { parseSoundbox } from '../public/lib/soundbox.js';

const NOW = new Date(2026, 11, 13, 15, 0, 0);
const shop = () => buildSampleState(NOW);
const say = (x) => respond(shop(), null, x, { now: NOW, lang: 'hi', lock: true });

test('"500g" is half a kilo, and "20 rupaye chhod diye" is a discount, not money paid', () => {
  const p = parseUtterance('Meena took 1.5 kg chawal and 500g cheeni, 20 rupaye chhod diye', shop(), { now: NOW });
  assert.deepEqual(p.lines.map((l) => l.q), [1500, 500]);
  assert.equal(p.discount, 2000);
  assert.notEqual(p.paid, 2000);
});

test('"10 percent discount" and "10%" are a share of the bill, not an item or ₹10', () => {
  assert.match(say('Meena ne 2 kilo chawal liya, 10 percent discount, cash').say, /छूट 12, कुल 108/);
  assert.match(say('Meena ne 2 kilo chawal liya, 10% discount, cash').say, /छूट 12, कुल 108/);
});

test('Marathi "उधारीत लिहा" puts it on udhaar', () => {
  assert.match(say('Sunita ne 2 kilo tandul ghetle, उधारीत लिहा').say, /पूरा उधार/);
});

test('"... instead of 2" and "2 ki jagah" fix the last entry, never add a sale', () => {
  assert.equal(parseUtterance('Cancel Sunita last entry and make it 3 kg rice instead of 2', shop(), { now: NOW }).intent, 'correct_last');
  assert.equal(parseUtterance('pichla galat hai, 2 ki jagah 3 kilo chawal', shop(), { now: NOW }).intent, 'correct_last');
  assert.doesNotMatch(say('pichla galat hai, 2 ki jagah 3 kilo chawal').say, / 2 दिए/);
});

test('"chhodo rehne do" is still not a discount', () => {
  assert.equal(parseUtterance('chhodo rehne do', shop(), { now: NOW }).discountMode ?? null, null);
});

test('Google Pay: the name in the title is the payer', () => {
  const a = parsePaymentAlert({ app: 'com.google.android.apps.nbu.paisa.user', title: 'Sunita Deshmukh', text: 'Paid you ₹45' });
  assert.equal(a.payer, 'Sunita Deshmukh');
  assert.equal(a.amount, 4500);
});

test('bank SMS "via UPI/<ref>/<NAME>" keeps the reference and the payer', () => {
  const m = parseBankSms('Rs.500.00 credited to A/c XX1234 on 13-12-26 via UPI/123456789012/RAMESH GUPTA. Avl Bal Rs 2000');
  assert.deepEqual(m, { amount: 50000, payer: 'Ramesh Gupta', ref: '123456789012' });
});

test('soundbox "GPay par 1,250 rupaye aaye"', () => {
  assert.deepEqual(parseSoundbox('GPay par 1,250 rupaye aaye'), { amount: 125000, app: 'Google Pay' });
});

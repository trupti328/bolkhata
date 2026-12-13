import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hearOrIgnore } from '../public/lib/listen-filter.js';
import { buildSampleState } from '../public/lib/seed.js';

const shop = buildSampleState(new Date('2026-12-13T10:00:00+05:30'));
const hear = (t, o) => hearOrIgnore(t, shop, o);

test('entries and khata questions are heard', () => {
  for (const t of ['Sunita ne 2 kilo chawal liya udhaar', 'सुनीता ने दो किलो चावल लिया', 'Meena ne 50 diye', 'aaj kitna becha', 'Sunita ka kitna baaki hai', 'बीस किलो चीनी आई']) {
    assert.equal(hear(t).accept, true, t);
  }
});

test('shop talk is ignored and never acted on', () => {
  for (const t of ['namaste bhaiya', 'aaj garmi bahut hai', 'haan haan theek hai', 'kal milte hain', 'hello haan bolo', 'चलो ठीक है']) {
    assert.equal(hear(t).accept, false, t);
  }
});

test('the wake word always gets through, and is taken off', () => {
  const r = hear('khata, Sunita ne 50 diye');
  assert.equal(r.accept, true);
  assert.equal(r.text, 'Sunita ne 50 diye');
  assert.equal(hear('खाता सुनीता का कितना बाकी है').text, 'सुनीता का कितना बाकी है');
});

test('strict mode: only sentences with the wake word', () => {
  assert.equal(hear('Sunita ne 50 diye', { strict: true }).accept, false);
  assert.equal(hear('likho Sunita ne 50 diye', { strict: true }).accept, true);
});

test('while a card is open: answers and fixes are heard, other talk is not', () => {
  const pending = { kind: 'confirm', req: { intent: 'sale' } };
  for (const t of ['haan', 'nahi, teen kilo', '200 diye', 'हो']) assert.equal(hear(t, { pending }).accept, true, t);
  for (const t of ['bhaiya jaldi karo', 'kya haal hai']) assert.equal(hear(t, { pending }).accept, false, t);
});

test("the app's own read-back coming back through the mic is ignored", () => {
  const said = 'सुनीता देशमुख: चावल 2 किलो। कुल 120, पूरा उधार। सही है?';
  assert.equal(hear('सुनीता देशमुख चावल 2 किलो कुल 120 पूरा उधार सही है', { lastSaid: said }).reason, 'echo');
});

import { createEar } from '../public/lib/listen-filter.js';

test('a sentence in two pieces, with other talk in between, is joined', () => {
  let clock = 0;
  const ear = createEar({ now: () => clock });
  assert.equal(ear.hear('Sunita ne', shop).reason, 'held');
  clock += 1500;
  assert.equal(ear.hear('bhaiya ek minute ruko', shop).accept, false, 'other talk passes by');
  clock += 1500;
  const r = ear.hear('do kilo chawal liya udhaar', shop);
  assert.equal(r.accept, true);
  assert.match(r.text, /^Sunita ne do kilo chawal liya udhaar$/);
});

test('the same entry said again (not heard the first time) is a repeat, not a second sale', () => {
  let clock = 0;
  const ear = createEar({ now: () => clock });
  assert.equal(ear.hear('Meena ne 50 diye', shop).accept, true);
  clock += 8000;
  assert.equal(ear.hear('Meena ne pachas diye', shop).reason, 'repeat');
  clock += 40000;
  assert.equal(ear.hear('Meena ne 50 diye', shop).accept, true, 'much later it is a new entry');
});

test('a held start is dropped after a while', () => {
  let clock = 0;
  const ear = createEar({ now: () => clock });
  ear.hear('Ramesh Gupta ne', shop);
  clock += 10000;
  assert.equal(ear.hear('namaste', shop).accept, false);
});

test('answers while a card is open are never treated as repeats', () => {
  const ear = createEar({ now: () => 0 });
  const pending = { kind: 'confirm', req: { intent: 'sale' } };
  assert.equal(ear.hear('haan', shop, { pending }).accept, true);
  assert.equal(ear.hear('haan', shop, { pending }).accept, true);
});

// Neon's review (13 Dec): shop talk that mentions goods or money is still talk.
const NEON_IGNORE = ['Are chawal mat lo wahan sasta hai', 'Tel bahut mehenga ho gaya', 'Arey biscuit gir gaya uthao',
  'Beta 500 ka chhutta dena', 'Do kilo atta kitne ka padega', 'Doodh ubal gaya gas band karo', 'Namak kam hai sabzi mein',
  'Chai patti ka dabba kahan hai', '50 rupaye ka auto laga', 'Bread expire toh nahi hui?'];
const NEON_ACCEPT = ['Pichla galat tha hatao', 'Last entry cancel karo', '200 cash aaya', '50 rupaye ka khulla saman becha',
  'Chhotu 20 rupaye le gaya', 'Naya grahak Raju 100 udhaar', '100 rupaye GPay aaya', 'Aaj ka gala kitna hua',
  'Udhaar list dikhao', 'Sabse purana baaki kiska'];

test('Neon: talk about goods or money is ignored', () => {
  for (const s of NEON_IGNORE) assert.equal(hear(s).accept, false, s);
});

test('Neon: corrections, money in and khata questions are taken', () => {
  for (const s of NEON_ACCEPT) assert.equal(hear(s).accept, true, s);
});

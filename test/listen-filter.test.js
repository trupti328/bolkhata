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

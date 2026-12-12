// Google Drive sync: two phones, one khata. Only the merge is tested here (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeKhata, remoteIsBehind, newIdTag } from '../public/lib/sync.js';
import { buildSampleState } from '../public/lib/seed.js';
import { Q, record, quoteSale, quotePayment, balanceOf, setItemPrice, addCustomer } from '../public/lib/ledger.js';

const NOW = new Date(2026, 11, 13, 15, 0, 0);
const at = (min) => new Date(NOW.getTime() + min * 60_000);
const cust = (s, name) => s.customers.find((c) => c.name === name).id;
const item = (s, key) => s.items.find((i) => i.key === key).id;
const stamp = (s, min) => ({ ...s, savedAt: at(min).toISOString() });

test('two phones add entries at the same time: both are kept, ids never collide, balances add up', () => {
  const shared = stamp(buildSampleState(NOW), 0);
  let phone = { ...shared, idTag: 'aaa' };
  let tablet = { ...shared, idTag: 'bbb' };
  const sunita = cust(shared, 'Sunita Deshmukh');
  phone = record(phone, quoteSale(phone, { customerId: sunita, lines: [{ itemId: item(phone, 'tel'), q: Q }], paid: 0 }), { now: at(1) }).state;
  tablet = record(tablet, quotePayment(tablet, { customerId: sunita, amount: 10000 }), { now: at(2) }).state;
  phone = stamp(phone, 1);
  tablet = stamp(tablet, 2);
  const { state, changed } = mergeKhata(phone, tablet);
  assert.ok(changed);
  assert.equal(state.entries.length, shared.entries.length + 2);
  assert.equal(new Set(state.entries.map((e) => e.id)).size, state.entries.length, 'no duplicate ids');
  assert.equal(balanceOf(state, sunita) - balanceOf(shared, sunita), 25000 - 10000);
  assert.equal(state.idTag, 'aaa', 'each device keeps its own tag');
  // Merging again changes nothing; the tablet's copy now needs the phone's entry.
  assert.equal(mergeKhata(state, tablet).changed, false);
  assert.ok(remoteIsBehind(state, tablet));
  assert.equal(remoteIsBehind(state, state), false);
});

test('the same history on both sides is not a change', () => {
  const s = stamp(buildSampleState(NOW), 0);
  assert.deepEqual(mergeKhata(s, s), { state: s, changed: false });
  assert.equal(mergeKhata(s, null).changed, false);
});

test('a new price or a new customer: the copy saved later wins, history is kept', () => {
  const shared = stamp(buildSampleState(NOW), 0);
  const tel = item(shared, 'tel');
  const later = stamp(addCustomer({ ...setItemPrice(shared, tel, 26000).state, idTag: 'bbb' }, { name: 'Imran Khan' }).state, 5);
  const { state } = mergeKhata({ ...shared, idTag: 'aaa' }, later);
  assert.equal(state.items.find((i) => i.id === tel).price, 26000);
  assert.ok(state.customers.some((c) => c.name === 'Imran Khan'));
});

test('device tags are short and safe for ids', () => {
  for (let i = 0; i < 50; i += 1) assert.match(newIdTag(), /^[a-z0-9]{3}$/);
});

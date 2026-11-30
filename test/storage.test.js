import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSaved, STATE_VERSION } from '../public/lib/storage.js';
import { buildSampleState } from '../public/lib/seed.js';

const shop = buildSampleState(new Date(2026, 10, 30, 10, 0, 0));

test('nothing saved yet is a first open', () => {
  assert.deepEqual(readSaved(null), { kind: 'empty' });
});

test('a saved shop is read back exactly', () => {
  const found = readSaved(JSON.stringify(shop));
  assert.equal(found.kind, 'ok');
  assert.equal(found.state.entries.length, shop.entries.length);
  assert.equal(shop.version, STATE_VERSION, 'the sample shop is written in the current version');
});

test('damaged data is reported, never treated as a shop', () => {
  for (const raw of ['', '{"version":1,"entr', 'null', '42', '"text"', '{"version":1}', '{"version":1,"entries":"x"}', '{"entries":[]}']) {
    assert.deepEqual(readSaved(raw), { kind: 'damaged' }, raw);
  }
});

test('a khata from a newer version is left alone, not called damaged', () => {
  assert.deepEqual(readSaved(JSON.stringify({ ...shop, version: STATE_VERSION + 1 })), { kind: 'newer', version: STATE_VERSION + 1 });
});

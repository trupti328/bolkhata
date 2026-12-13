// In-app update and Drive sign-in in the Android app. No network and no phone: the updater
// plugin, the phone's sign-in and Google's Drive are all stand-ins.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { applyUpdate } from '../public/lib/updates.js';
import { needsPerson, getToken, readKhata, hasNativeSignIn, signOut } from '../public/drive.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  delete globalThis.Capacitor;
  delete globalThis.window;
  delete globalThis.sessionStorage;
  globalThis.fetch = realFetch;
});

// ---------- update: the plugin refuses a download without the zip's SHA-256 ----------
test('the update is downloaded with the checksum from update.json, then switched to', async () => {
  const calls = [];
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      CapacitorUpdater: {
        download: async (o) => { calls.push(['download', o]); return { id: 'b1' }; },
        set: async (b) => { calls.push(['set', b]); },
      },
    },
  };
  const checksum = 'a'.repeat(64);
  const ok = await applyUpdate({ commit: 'abc1234', bundle: 'https://x.example/app-bundle.zip', checksum });
  assert.equal(ok, true);
  assert.deepEqual(calls[0], ['download', { url: 'https://x.example/app-bundle.zip', version: 'abc1234', checksum }]);
  assert.deepEqual(calls[1], ['set', { id: 'b1' }]);
});

test('no updater plugin: the app is told it needs a new APK', async () => {
  globalThis.Capacitor = { isNativePlatform: () => true, Plugins: {} };
  assert.equal(await applyUpdate({ commit: 'abc1234', bundle: 'https://x.example/app-bundle.zip', checksum: 'a'.repeat(64) }), false);
});

// ---------- Drive: only a real "Google needs you" asks for a tap ----------
test('which failures need a person', () => {
  for (const m of ['sign_in_needed', 'signed_out', 'popup_closed', 'popup_failed_to_open', 'interaction_required', 'no_client_id']) {
    assert.equal(needsPerson(new Error(m)), true, m);
  }
  // hiccups: the phone's sign-in service busy, a missing token, a Drive error: the next sync retries
  for (const m of ['sign_in_failed: 7: network error', 'native_sign_in_failed', 'drive_500', 'Failed to fetch']) {
    assert.equal(needsPerson(new Error(m)), false, m);
  }
});

function phone(tokens) {
  let asked = 0;
  const store = new Map();
  globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  globalThis.window = {
    BolKhataNative: { getGoogleToken: async () => ({ accessToken: tokens[Math.min(asked++, tokens.length - 1)], expiresIn: 2700 }) },
  };
  signOut(); // drive.js keeps the last token in memory: start each test without one
  return { asked: () => asked, store };
}

test('in the app the token is held for minutes, not most of an hour', async () => {
  const p = phone(['t1']);
  assert.equal(hasNativeSignIn(), true);
  await getToken();
  const saved = JSON.parse(p.store.get('bolkhata.driveToken'));
  const left = saved.expires - Date.now();
  assert.ok(left <= 5 * 60_000 && left > 4 * 60_000, `kept for ${left} ms`);
});

test('a rejected token is replaced by a fresh one from the phone, once, without a tap', async () => {
  const p = phone(['old', 'fresh']);
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push(init.headers.authorization);
    return init.headers.authorization === 'Bearer old'
      ? { ok: false, status: 401 }
      : { ok: true, status: 200, json: async () => ({ files: [] }) };
  };
  const out = await readKhata();
  assert.deepEqual(out, { khata: null, fileId: null });
  assert.deepEqual(seen, ['Bearer old', 'Bearer fresh']);
  assert.equal(p.asked(), 2);
});

test('a token Google keeps rejecting ends as signed_out (that one does need a tap)', async () => {
  phone(['bad']);
  globalThis.fetch = async () => ({ ok: false, status: 401 });
  await assert.rejects(readKhata(), /signed_out/);
});

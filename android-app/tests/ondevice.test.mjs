// native.js's recognizer stand-in against a fake speech plugin: the on-device
// Web Speech API shape (processLocally, available, install) and its errors.
// Whether Android really does it is checked on the phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'native-web', 'native.js'), 'utf8');

// Runs native.js in a fresh page whose speech plugin is `speech`; returns the page.
function load(speech) {
  const plugins = {
    SpeechRecognition: {
      checkPermissions: async () => ({ speechRecognition: 'granted' }),
      requestPermissions: async () => ({ speechRecognition: 'granted' }),
      checkSupport: async () => ({ checked: false }),
      available: async () => ({ available: true }),
      stop: async () => {},
      ...speech,
    },
    TextToSpeech: { getSupportedLanguages: async () => ({ languages: [] }), stop: async () => {} },
    GoogleDrive: {},
  };
  const win = {
    Capacitor: { isNativePlatform: () => true, registerPlugin: (name) => plugins[name] },
    localStorage: { getItem: () => null },
    navigator: {},
    console: { log() {} },
    setTimeout,
  };
  win.window = win;
  vm.runInNewContext(source, win);
  return win;
}

const status = (over) => ({ api: 34, available: true, installed: false, pending: false, supported: false, online: true, ...over });
const askStatus = async (s, opts = { langs: ['hi-IN'], processLocally: true }) =>
  load({ onDeviceStatus: async () => s }).SpeechRecognition.available(opts);

test('status maps to Chrome availability', async () => {
  assert.equal(await askStatus(status({ installed: true, supported: true })), 'available');
  assert.equal(await askStatus(status({ pending: true, supported: true })), 'downloading');
  assert.equal(await askStatus(status({ supported: true })), 'downloadable');
  assert.equal(await askStatus(status()), 'unavailable');
  assert.equal(await askStatus(status({ available: false })), 'unavailable');
  // Android before 13 cannot say what is installed.
  assert.equal(await askStatus(status({ api: 31, installed: null, pending: null, supported: null })), 'available');
  assert.equal(await askStatus(status({ api: 30, available: false, installed: null })), 'unavailable');
});

test('several languages: as ready as the least ready', async () => {
  const win = load({
    onDeviceStatus: async ({ language }) => status(language === 'hi-IN' ? { installed: true } : { supported: true }),
  });
  assert.equal(await win.SpeechRecognition.available({ langs: ['hi-IN', 'mr-IN'], processLocally: true }), 'downloadable');
});

test('a plugin without onDeviceStatus is unavailable', async () => {
  const win = load({});
  assert.equal(await win.SpeechRecognition.available({ langs: ['hi-IN'], processLocally: true }), 'unavailable');
});

test('install asks Android to download each language', async () => {
  const asked = [];
  const win = load({ downloadOnDevice: async ({ language }) => { asked.push(language); return { started: true }; } });
  assert.equal(await win.SpeechRecognition.install({ langs: ['hi-IN', 'mr-IN'], processLocally: true }), true);
  assert.deepEqual(asked, ['hi-IN', 'mr-IN']);
  const old = load({ downloadOnDevice: async () => ({ started: false, reason: 'android_too_old' }) });
  assert.equal(await old.SpeechRecognition.install({ langs: ['hi-IN'], processLocally: true }), false);
});

// Starts one sentence and waits for the recognizer to finish; returns what start() got and the events.
async function listen({ processLocally, startResult }) {
  const started = [];
  const win = load({
    start: async (o) => { started.push(o); return startResult(o); },
  });
  const rec = new win.SpeechRecognition();
  if (processLocally !== undefined) rec.processLocally = processLocally;
  const events = { errors: [], results: [] };
  rec.onerror = (e) => events.errors.push(e.error);
  rec.onresult = (e) => events.results.push(e.results[0][0].transcript);
  await new Promise((resolve) => { rec.onend = resolve; rec.start(); });
  return { started, ...events };
}

test('processLocally passes onDevice to start', async () => {
  const local = await listen({ processLocally: true, startResult: async () => ({ matches: ['sunita ka baaki'] }) });
  assert.equal(local.started[0].onDevice, true);
  assert.deepEqual(local.results, ['sunita ka baaki']);
  const online = await listen({ startResult: async () => ({ matches: ['x'] }) });
  assert.equal(online.started[0].onDevice, false);
});

test('on_device_unavailable becomes language-not-supported', async () => {
  const r = await listen({
    processLocally: true,
    startResult: async () => { throw Object.assign(new Error('on_device_unavailable'), { code: 'on_device_unavailable' }); },
  });
  assert.deepEqual(r.errors, ['language-not-supported']);
  assert.equal(r.started.length, 1); // no retry on the online recognizer
});

// Speech in and out, using what the browser already has. No API key.
//
// Listening uses the Web Speech API (Chrome and Edge). It needs a secure page
// (localhost or https) and an internet connection. Speaking uses the phone's
// own text-to-speech voices and works offline.

const Recognition = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
const LOCALE = { hi: 'hi-IN', mr: 'mr-IN', en: 'en-IN' };

export const canListen = () => Boolean(Recognition) && window.isSecureContext;
export const hasRecognition = () => Boolean(Recognition);
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

// ---------- listening on the phone only ----------
// "Private" (the default): speech is turned into text ON the phone, and no audio leaves it.
// Chrome and the Android app both use the on-device Web Speech API shape:
//   SpeechRecognition.available({ langs, processLocally: true }) -> 'available' | 'downloadable' | 'downloading' | 'unavailable'
//   SpeechRecognition.install({ langs, processLocally: true })   -> starts the language download
//   recognition.processLocally = true                             -> recognise on the device only
// (The Android app's native.js provides the same shape over Android's on-device recognizer.)
const PRIVATE_KEY = 'bolkhata.privateListening';
// On by default only where it can work: the Android app, or a browser with on-device recognition.
// Elsewhere (older Chrome on Android) the mic would just refuse, so it starts off there.
export const privateListening = () => {
  try {
    const v = localStorage.getItem(PRIVATE_KEY);
    if (v !== null) return v !== '0';
  } catch { /* fall through */ }
  return Boolean(globalThis.Capacitor?.isNativePlatform?.() || globalThis.BolKhataNative || (Recognition && typeof Recognition.available === 'function'));
};
export function setPrivateListening(on) { try { localStorage.setItem(PRIVATE_KEY, on ? '1' : '0'); } catch { /* not kept */ } }
export const localLocale = (lang) => LOCALE[lang] || 'hi-IN';

// 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported' (no on-device API here)
export async function speechStatus(lang) {
  if (!Recognition || typeof Recognition.available !== 'function') return 'unsupported';
  try {
    return await Recognition.available({ langs: [localLocale(lang)], processLocally: true });
  } catch {
    return 'unavailable';
  }
}

// Start downloading the language for on-device listening. True when the download started.
export async function installSpeech(lang) {
  if (!Recognition || typeof Recognition.install !== 'function') return false;
  try {
    return Boolean(await Recognition.install({ langs: [localLocale(lang)], processLocally: true }));
  } catch {
    return false;
  }
}

// Listen for one sentence. Chrome stops by itself when the speaker pauses.
// onResult receives up to three guesses, best first. local: recognise on the device only
// (throws 'local-unsupported' where that cannot be promised).
export function listen(lang, { onInterim, onResult, onError, onEnd }, { local = false } = {}) {
  const rec = new Recognition();
  if (local) {
    if (!('processLocally' in rec) && typeof Recognition.available !== 'function') throw new Error('local-unsupported');
    rec.processLocally = true;
  }
  rec.lang = LOCALE[lang] || 'hi-IN';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 3;
  let gotFinal = false;

  rec.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const res = event.results[i];
      if (res.isFinal) {
        gotFinal = true;
        const guesses = Array.from(res).map((a) => a.transcript.trim()).filter(Boolean);
        if (guesses.length) onResult(guesses);
      } else {
        interim += res[0].transcript;
      }
    }
    if (interim && !gotFinal) onInterim(interim);
  };
  rec.onerror = (event) => onError(event.error);
  rec.onend = () => onEnd(gotFinal);
  rec.start();
  return { stop: () => rec.stop(), abort: () => rec.abort() };
}

// Hands-free: keep listening across sentences, pauses and other people talking. Each
// finished stretch of speech comes to onSegment (up to three guesses); partial words to onInterim.
// The browser ends a session after a long silence; the app starts a new one.
export function listenLive(lang, { onInterim, onSegment, onError, onEnd }, { local = false } = {}) {
  const rec = new Recognition();
  if (local) {
    if (!('processLocally' in rec) && typeof Recognition.available !== 'function') throw new Error('local-unsupported');
    rec.processLocally = true;
  }
  rec.lang = LOCALE[lang] || 'hi-IN';
  rec.interimResults = true;
  rec.continuous = true;
  rec.maxAlternatives = 3;
  let heardAny = false;
  rec.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const res = event.results[i];
      if (res.isFinal) {
        const guesses = Array.from(res).map((a) => a.transcript.trim()).filter(Boolean);
        if (guesses.length) { heardAny = true; onSegment(guesses); }
      } else interim += res[0].transcript;
    }
    if (interim) onInterim(interim);
  };
  rec.onerror = (event) => onError(event.error);
  rec.onend = () => onEnd(heardAny);
  rec.start();
  return { stop: () => rec.stop(), abort: () => rec.abort() };
}

let voices = [];
function loadVoices() {
  voices = window.speechSynthesis.getVoices();
}
if (canSpeak()) {
  loadVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
}

// The owner's choice (Settings), per language: a voice name, and a speed.
const prefs = () => { try { return JSON.parse(localStorage.getItem('bolkhata.voice') || '{}'); } catch { return {}; } };
export function setVoiceChoice(lang, name) {
  const p = prefs();
  if (name) p[lang] = name; else delete p[lang];
  try { localStorage.setItem('bolkhata.voice', JSON.stringify(p)); } catch { /* not kept */ }
}
export function setVoiceRate(rate) {
  const p = prefs();
  p.rate = rate;
  try { localStorage.setItem('bolkhata.voice', JSON.stringify(p)); } catch { /* not kept */ }
}
export const voiceChoice = (lang) => prefs()[lang] || '';
export const voiceRate = () => Number(prefs().rate) || 1;

// The voices this phone has that can read the language (Hindi voices also read Marathi).
export function voicesFor(lang) {
  const want = (LOCALE[lang] || 'hi-IN').slice(0, 2).toLowerCase();
  const ok = (v) => v.lang.toLowerCase().startsWith(want) || (lang === 'mr' && v.lang.toLowerCase().startsWith('hi'));
  return voices.filter(ok).map((v) => ({ name: v.name, lang: v.lang, local: v.localService }));
}

// Marathi voices are missing on many phones; a Hindi voice reads Devanagari Marathi well.
function pickVoice(lang) {
  const chosen = voiceChoice(lang) && voiceChoice(lang) !== AI_VOICE && voices.find((v) => v.name === voiceChoice(lang));
  if (chosen) return chosen;
  const want = LOCALE[lang] || 'hi-IN';
  return voices.find((v) => v.lang === want)
    || voices.find((v) => v.lang.toLowerCase().startsWith(lang))
    || (lang !== 'en' && (voices.find((v) => v.lang === 'hi-IN') || voices.find((v) => v.lang.startsWith('hi'))))
    || null;
}

// The AI voice (Settings): spoken by the server (/api/speak, OpenRouter), played here.
// Off, offline, slow (4 s) or failing: the phone's own voice speaks instead.
export const AI_VOICE = '__ai__';
let speakUrl = '';
let playing = null;
export function setSpeakUrl(url) { speakUrl = url || ''; }
export const aiVoiceAvailable = () => Boolean(speakUrl);

async function speakOnline(text, lang) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(speakUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, lang }), signal: controller.signal });
    if (!res.ok || !(res.headers.get('content-type') || '').startsWith('audio')) return false;
    const url = URL.createObjectURL(await res.blob());
    clearTimeout(timer);
    return await new Promise((resolve) => {
      const audio = new Audio(url);
      playing = audio;
      audio.playbackRate = voiceRate();
      const done = (ok) => { URL.revokeObjectURL(url); if (playing === audio) playing = null; resolve(ok); };
      audio.onended = () => done(true);
      audio.onerror = () => done(false);
      audio.play().catch(() => done(false));
    });
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function speak(text, lang) {
  const offline = (() => { try { return localStorage.getItem('bolkhata.offlineOnly') === '1'; } catch { return false; } })();
  // The natural AI voice is the default when the server has one; a phone voice the owner picked wins.
  const choice = voiceChoice(lang);
  if (text && !offline && choice === AI_VOICE && speakUrl && navigator.onLine && await speakOnline(text, lang)) return true;
  return speakOnDevice(text, lang);
}

function speakOnDevice(text, lang) {
  return new Promise((resolve) => {
    if (!canSpeak() || !text) {
      resolve(false);
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voice = pickVoice(lang);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else {
      u.lang = LOCALE[lang] || 'hi-IN';
    }
    u.rate = voiceRate();
    let finished = false;
    const done = (ok) => {
      if (!finished) {
        finished = true;
        resolve(ok);
      }
    };
    u.onend = () => done(true);
    u.onerror = () => done(false);
    window.speechSynthesis.speak(u);
    // Some Chrome builds never fire onend. Do not let the app hang waiting for it.
    setTimeout(() => done(true), Math.min(20000, 2000 + text.length * 110));
  });
}

export function stopSpeaking() {
  if (playing) { playing.pause(); playing = null; }
  if (canSpeak()) window.speechSynthesis.cancel();
}

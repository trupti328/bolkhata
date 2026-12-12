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

// Listen for one sentence. Chrome stops by itself when the speaker pauses.
// onResult receives up to three guesses, best first.
export function listen(lang, { onInterim, onResult, onError, onEnd }) {
  const rec = new Recognition();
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
  const chosen = voiceChoice(lang) && voices.find((v) => v.name === voiceChoice(lang));
  if (chosen) return chosen;
  const want = LOCALE[lang] || 'hi-IN';
  return voices.find((v) => v.lang === want)
    || voices.find((v) => v.lang.toLowerCase().startsWith(lang))
    || (lang !== 'en' && (voices.find((v) => v.lang === 'hi-IN') || voices.find((v) => v.lang.startsWith('hi'))))
    || null;
}

export function speak(text, lang) {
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
  if (canSpeak()) window.speechSynthesis.cancel();
}

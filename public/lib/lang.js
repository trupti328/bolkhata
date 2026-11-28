// Which language the app shows and listens in.
//
// Chrome's speech recognition must be told the language before you speak; it
// cannot detect it. So in Auto mode the app listens in its best guess, reads the
// words that come back (the parser understands Hindi, Marathi and English in
// either script), and switches to the language actually spoken for the screen,
// the reply, and the next time it listens.
//
// A locked mode (हिं / मरा / EN) never changes on its own.

export const LANGS = ['hi', 'mr', 'en'];
export const MODES = ['auto', ...LANGS];

// First guess in Auto mode: the phone's or browser's own language.
// A Marathi phone starts in Marathi; a laptop set to English starts in English.
export function startLang(browserLangs = []) {
  for (const tag of browserLangs) {
    const base = String(tag || '').toLowerCase().slice(0, 2);
    if (LANGS.includes(base)) return base;
  }
  return 'hi';
}

// After each sentence: in Auto mode, follow the language that was clearly spoken.
// Short answers ("haan", "Gupta", "300") say nothing about the language, so the
// current one stays.
export function followSpeech(mode, current, outcome) {
  if (mode !== 'auto') return current;
  if (outcome && outcome.langSure && LANGS.includes(outcome.lang)) return outcome.lang;
  return current;
}

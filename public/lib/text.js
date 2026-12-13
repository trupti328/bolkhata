// Text clean-up for the parser.
//
// Chrome's hi-IN and mr-IN speech recognition usually returns Devanagari
// ("रमेश ने दो किलो चीनी"), while en-IN returns Latin ("Ramesh ne do kilo cheeni").
// Everything is turned into Latin letters first, then into a loose "phonetic key"
// so that cheeni, chini and चीनी all become the same key: "chini".

const CONSONANTS = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'ऩ': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ऱ': 'r', 'ल': 'l', 'ळ': 'l', 'ऴ': 'l', 'व': 'v',
  'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
  // Precomposed nukta letters (NFC usually splits these into letter + ़).
  'क़': 'k', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'dh', 'फ़': 'f', 'य़': 'y',
};
// Letter + nukta (़): ज़ is z, फ़ is f; the rest keep their sound for our purposes.
const NUKTA = { j: 'z', ph: 'f' };

const VOWELS = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ऋ': 'ri',
  'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऍ': 'e', 'ऑ': 'o', 'ॲ': 'a', 'ऎ': 'e', 'ऒ': 'o',
};
const MATRAS = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॅ': 'e', 'ॉ': 'o', 'ॆ': 'e', 'ॊ': 'o',
};
const VIRAMA = '्';
const NUKTA_SIGN = '़';
const NASAL = new Set(['ं', 'ँ']);
const VISARGA = 'ः';

// Split one Devanagari word into consonant / vowel units.
function units(word) {
  const list = [];
  for (const ch of word) {
    const last = list[list.length - 1];
    if (CONSONANTS[ch]) list.push({ kind: 'c', base: CONSONANTS[ch], vowel: null, nasal: false, tail: '' });
    else if (ch === NUKTA_SIGN && last?.kind === 'c') last.base = NUKTA[last.base] || last.base;
    else if (MATRAS[ch] && last?.kind === 'c') last.vowel = MATRAS[ch];
    else if (ch === VIRAMA && last?.kind === 'c') last.vowel = '';
    else if (NASAL.has(ch) && last) last.nasal = true;
    else if (ch === VISARGA && last) last.tail += 'h';
    else if (VOWELS[ch]) list.push({ kind: 'v', value: VOWELS[ch], nasal: false, tail: '' });
    // Anything else (avagraha, stray marks) is dropped.
  }
  return list;
}

// Does this unit end up carrying a vowel sound?
const hasVowel = (u) => u.kind === 'v' || (u.kind === 'c' && u.vowel !== '' && u.out !== '');

export function transliterateWord(word) {
  const list = units(word);
  const consonants = list.filter((u) => u.kind === 'c').length;
  let out = '';
  list.forEach((u, i) => {
    if (u.kind === 'v') {
      out += u.value + (u.nasal ? 'n' : '') + u.tail;
      return;
    }
    let vowel = u.vowel;
    if (vowel === null) {
      // The inherent "a". Hindi and Marathi drop it at the end of a word and
      // between two syllables that have vowels: कितना -> kitna, not kitana.
      const next = list[i + 1];
      const prev = list[i - 1];
      const isLast = !next;
      // A following consonant "has a vowel" if it carries a matra, or keeps its own
      // inherent "a" (it is not word-final). A virama (्) means no vowel at all.
      const nextHasVowel = next?.kind === 'c' &&
        (next.vowel === null ? list[i + 2] !== undefined || next.nasal : next.vowel !== '');
      if (u.nasal) vowel = 'a';
      else if (isLast) vowel = consonants === 1 && list.length === 1 ? 'a' : '';
      else if (i > 0 && prev && hasVowel(prev) && nextHasVowel) vowel = '';
      else vowel = 'a';
    }
    // Spoken Marathi writes the "-a" ending with a final ं on a bare consonant:
    // विकलं, दिलं, होतं are said like vikla, dila, hota, so the n is dropped there.
    // Hindi's final ं always sits on a vowel sign (में, हैं, नहीं) and keeps its n.
    const marathiEnding = u.nasal && u.vowel === null && !list[i + 1] && list.length > 1;
    u.out = vowel;
    out += u.base + vowel + (u.nasal && !marathiEnding ? 'n' : '') + u.tail;
  });
  return out;
}

export function transliterate(text) {
  return String(text).replace(/[ऀ-ॿ]+/g, (run) => {
    const cleaned = run.replace(/[।॥]/g, ' ');
    return cleaned.split(' ').map((w) => (w ? transliterateWord(w) : w)).join(' ');
  });
}

// A loose spelling key: long vowels shortened, doubled consonants merged,
// w/v and z/j treated alike, sh as s. Numbers stay as they are.
export function phoneticKey(word) {
  let w = String(word).toLowerCase().replace(/[^a-z0-9.]/g, '');
  if (/^[0-9.]+$/.test(w)) return w;
  w = w
    .replace(/chh/g, 'ch')
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/sh/g, 's')
    .replace(/ee|ii/g, 'i')
    .replace(/oo|uu/g, 'u')
    .replace(/a{2,}/g, 'a')
    .replace(/([bcdfghjklmnprstvy])\1+/g, '$1');
  return w;
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// A name in Latin letters for English screens, made from Devanagari spelling: each word
// capitalised; a long "aa" after the first letter shortened (राजेश -> raajesh -> Rajesh,
// करीना -> kareenaa -> Kareena) but kept at the start (Aarti); a final "ee" written "i"
// (गांधी -> gaandhee -> Gandhi).
export const tidyName = (latin) => String(latin || '').trim().split(/\s+/).filter(Boolean)
  .map((w) => w.replace(/(?<=.)aa/gi, 'a').replace(/ee$/i, 'i'))
  .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
  .join(' ');

export const hasDevanagari = (text) => /[ऀ-ॿ]/.test(String(text));

// Turn raw speech into tokens: { raw, key }.
export function tokenize(text) {
  let t = String(text || '').normalize('NFC');
  t = t.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)); // ३०० -> 300
  t = t.replace(/₹\s*/g, ' rs ');
  t = t.replace(/%/g, ' percent ');
  // Chrome splits payment-app names into two words: "फोन पे", "जी पे", "पे टीएम".
  t = t.replace(/फोन\s+पे/g, 'फोनपे').replace(/जी\s+पे/g, 'जीपे').replace(/पे\s+टी\s?एम/g, 'पेटीएम');
  t = transliterate(t).toLowerCase();
  // Brand names that contain a number or one of the app's own words ("5 Star", "7 Up",
  // "All Out") are one word, so "ek 5 Star" is one chocolate, not five stars.
  t = t.replace(/\b(?:5|five|faiv|phaaiv|phaiv)\s*(?:star|staar)\b/g, 'fivestar')
    .replace(/\b(?:7|seven|sevan)\s*(?:up|ap|aap)\b/g, 'sevenup')
    .replace(/\b(?:7|seven|sevan)\s*o\s*(?:clock|klok|klock)\b/g, 'sevenoclock')
    .replace(/\b(?:all|ol|aal|ol)\s*(?:out|aaut|aut|aout)\b/g, 'allout');
  t = t.replace(/(\d),(?=\d{2,3}\b)/g, '$1'); // 1,200 and 1,20,000
  t = t.replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2'); // 2kg -> 2 kg
  t = t.replace(/[^a-z0-9.\s]/g, ' ').replace(/(?<![0-9])\.|\.(?![0-9])/g, ' ');
  return t.split(/\s+/).filter(Boolean).map((raw) => ({ raw, key: phoneticKey(raw) }));
}

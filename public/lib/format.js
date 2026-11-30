// Display and speech formatting for money, quantities and names.

import { Q } from './ledger.js';

export const UNIT_LABEL = {
  kg: { hi: 'किलो', mr: 'किलो', en: 'kg' },
  g: { hi: 'ग्राम', mr: 'ग्रॅम', en: 'g' },
  litre: { hi: 'लीटर', mr: 'लिटर', en: 'litre' },
  ml: { hi: 'मिली', mr: 'मिली', en: 'ml' },
  packet: { hi: 'पैकेट', mr: 'पाकीट', en: 'packet' },
  piece: { hi: 'नग', mr: 'नग', en: 'pc' },
  dozen: { hi: 'दर्जन', mr: 'डझन', en: 'dozen' },
};

// Friendly words for common fractions of a kilo or litre.
const FRACTION_WORDS = {
  hi: { 250: 'पाव', 500: 'आधा', 750: 'पौना', 1500: 'डेढ़', 2500: 'ढाई' },
  mr: { 250: 'पाव', 500: 'अर्धा', 750: 'पाऊण', 1500: 'दीड', 2500: 'अडीच' },
  en: {},
};

// 34000 -> "340", 1250 -> "12.50", 120000 -> "1,200"
export function money(paise) {
  const r = paise / 100;
  return Number.isInteger(r)
    ? r.toLocaleString('en-IN')
    : r.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const rupee = (paise) => `₹${money(paise)}`;

export function qty(q, unit, lang = 'hi') {
  const words = FRACTION_WORDS[lang] || {};
  if ((unit === 'kg' || unit === 'litre') && words[q]) return `${words[q]} ${UNIT_LABEL[unit][lang]}`;
  if (unit === 'kg' && q < Q && q % 250 !== 0) return `${q} ${UNIT_LABEL.g[lang]}`;
  if (unit === 'litre' && q < Q && q % 250 !== 0) return `${q} ${UNIT_LABEL.ml[lang]}`;
  const n = Math.round((q / Q) * 1000) / 1000;
  const label = UNIT_LABEL[unit]?.[lang] ?? unit;
  // English needs plurals ("3 packets"); Hindi and Marathi labels stay the same.
  const plural = { packet: 'packets', litre: 'litres', pc: 'pcs' };
  return `${n} ${lang === 'en' && n !== 1 && plural[label] ? plural[label] : label}`;
}

export const itemName = (item, lang = 'hi') => item?.names?.[lang] || item?.names?.en || item?.key || '?';

// Customers and areas: Devanagari in Hindi and Marathi when we have it, Latin in English.
export const personName = (c, lang = 'hi') => (c ? (lang !== 'en' && c.nameLocal) || c.name : '');
export const placeName = (c, lang = 'hi') => (c ? (lang !== 'en' && c.areaLocal) || c.area || '' : '');

// Digits stay 0-9 in every language, the same as money (₹800) and UPI apps.
// Only the words around them change: "सुबह 11:57", "सकाळी 11:57", "11:57 am".
const DAY_PARTS = {
  hi: [[5, 'सुबह'], [12, 'दोपहर'], [16, 'शाम'], [19, 'रात']],
  mr: [[5, 'सकाळी'], [12, 'दुपारी'], [16, 'संध्याकाळी'], [19, 'रात्री']],
};

export function timeOf(iso, lang = 'hi') {
  const d = new Date(iso);
  if (lang === 'en' || !DAY_PARTS[lang]) return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const parts = DAY_PARTS[lang];
  const hour = d.getHours();
  let word = parts[parts.length - 1][1]; // before 5 am counts as night
  for (const [from, w] of parts) if (hour >= from) word = w;
  return `${word} ${hour % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function dayOf(iso, lang = 'hi') {
  const d = new Date(iso);
  return d.toLocaleDateString(lang === 'en' ? 'en-IN' : `${lang}-IN`, { day: 'numeric', month: 'short', numberingSystem: 'latn' });
}

// An expiry date ("2027-03-12") as "12 मार्च 2027" / "12 Mar 2027".
export function dateOf(isoDate, lang = 'hi') {
  const [y, m, d] = String(isoDate).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(lang === 'en' ? 'en-IN' : `${lang}-IN`, { day: 'numeric', month: 'short', year: 'numeric', numberingSystem: 'latn' });
}

// Whole days from today to a date: 0 is today, negative once it has passed.
export function daysUntil(isoDate, now = new Date()) {
  const [y, m, d] = String(isoDate).split('-').map(Number);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((new Date(y, m - 1, d) - today) / 86400000);
}

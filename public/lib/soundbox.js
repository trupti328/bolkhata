// A payment soundbox line as speech recognition writes it:
// "PhonePe par 38 rupaye prapt hue", "Paytm par ₹120 received", "पेटीएम पर 120 रुपए प्राप्त हुए".
// The wording must be checked against a real soundbox before relying on it.
import { amountIn } from './money-text.js';
import { parseAmountAnswer } from './parser.js';

const IN = /\b(prapt|praapt|received|recieved|jama|mile|mila|aaye|aaya|aayi|aye|aya)\b|प्राप्त|प्राप्‍त|जमा|मिले|मिला|आए|आये|आया/i;
const APPS = [
  [/phone ?pe|फोनपे|फ़ोनपे|फोन पे/i, 'PhonePe'], [/paytm|pay ?tm|पेटीएम/i, 'Paytm'],
  [/google ?pay|g ?pay|गूगल पे|जीपे/i, 'Google Pay'], [/bharat ?pe|भारतपे|भारत पे/i, 'BharatPe'],
];

// -> { amount, app } or null. Spoken numbers ("teen sau") work too.
export function parseSoundbox(text) {
  const s = String(text || '');
  if (!IN.test(s)) return null;
  const app = (APPS.find(([re]) => re.test(s)) || [null, null])[1];
  if (!app) return null; // without an app name it may just be the shopkeeper talking
  let amount = amountIn(s);
  if (!amount) {
    const spoken = parseAmountAnswer(s);
    amount = typeof spoken === 'number' && spoken > 0 ? spoken : null;
  }
  return amount ? { amount, app } : null;
}

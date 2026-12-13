// Payment-app alerts on the shop's phone ("₹120 received from Sunita Deshmukh").
// The Android app's notification listener hands over the raw text; this decides
// whether it is money coming in, and how much, from whom. No parsing in Android.
import { amountIn, payerIn } from './money-text.js';

const IN = /\b(received|credited|paid you|has paid|sent you)\b|प्राप्त|मिले|जमा/i;
const OUT = /\b(paid to|sent to|debited|you paid|payment of .* to)\b/i;

const APPS = [
  [/phonepe/i, 'PhonePe'], [/paytm|one97/i, 'Paytm'], [/paisa|google ?pay|gpay/i, 'Google Pay'],
  [/bharatpe/i, 'BharatPe'], [/bhim|npci/i, 'BHIM'],
];
const appName = (s) => (APPS.find(([re]) => re.test(s)) || [null, null])[1];

// { app (package name), title, text } -> { amount, payer, app, ref } or null.
export function parsePaymentAlert({ app = '', title = '', text = '' } = {}) {
  const s = `${title} ${text}`;
  if (!IN.test(s) || OUT.test(s)) return null;
  const amount = amountIn(s);
  if (!amount) return null;
  const ref = (s.match(/(?:ref(?:\s*no)?|utr|rrn)[\s:.#-]*([0-9]{6,})/i) || [])[1] || null;
  // Title and text are separate lines on the phone: read the payer from each on its own,
  // so "Received ₹1 from Anish Kumar" + "Money added to your bank account" stays "Anish Kumar".
  // Google Pay puts the person's name alone in the title ("Sunita Deshmukh" / "Paid you ₹45").
  const nameOnly = /^[\p{L} .']{3,40}$/u.test(title.trim()) && !/payment|received|paid|upi|alert|failed|credited|bank|money|google|phonepe|paytm/i.test(title)
    ? title.trim() : null;
  const payer = payerIn(title) || payerIn(text) || nameOnly;
  return { amount, payer, app: appName(`${app} ${s}`), ref };
}

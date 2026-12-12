// Bank SMS: money that reached the shop's account. Debits are ignored.
// In the Android app SMS arrive by themselves; on the website the demo panel's
// "bank check" feeds sample messages through the same parser.
import { amountIn, payerIn } from './money-text.js';

const CREDIT = /\b(credited|received|deposited|cr\b|credit(?:ed)?)\b|जमा/i;
const DEBIT = /\b(debited|spent|withdrawn|sent to|paid to|dr\b|debit)\b/i;

// One message -> { amount, payer, ref } or null.
export function parseBankSms(text) {
  const s = String(text || '');
  if (!CREDIT.test(s)) return null;
  // Money going out: "Rs 250 debited from A/c XX1234 and credited to VPA shop@okaxis" names
  // both sides, so any debit wording means it is not money coming in.
  if (DEBIT.test(s)) return null;
  const amount = amountIn(s);
  if (!amount) return null;
  const ref = (s.match(/(?:upi\s*ref(?:\s*no)?|ref(?:\s*no)?|rrn|utr)[\s:.#-]*([0-9]{6,})/i) || [])[1] || null;
  return { amount, payer: payerIn(s), ref };
}

// Several messages pasted or forwarded together: blank lines separate them;
// a block with more than one credit or debit is split line by line.
export function splitMessages(text) {
  const out = [];
  for (const block of String(text || '').split(/\n\s*\n/)) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const kinds = lines.filter((l) => CREDIT.test(l) || DEBIT.test(l)).length;
    if (kinds > 1) out.push(...lines); else if (lines.length) out.push(lines.join(' '));
  }
  return out;
}

export const parseBankMessages = (text) => splitMessages(text).map(parseBankSms).filter(Boolean);

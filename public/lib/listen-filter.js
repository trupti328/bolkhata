// Hands-free listening hears everything in the shop. This decides, for each sentence heard,
// whether it is meant for the khata (accept) or just shop talk (ignore). Ignored sentences
// are dropped on the phone: not answered, not saved, not logged, not sent anywhere.
//
// Accept:
//   - anything that starts with the wake word: "khata, ...", "खाता ...", "likho ...", "लिहा ..."
//   - an entry: a sale, payment, return, stock, udhaar, reminder, limit... that names a known
//     customer, a known item, or an amount
//   - a question about the khata ("Sunita ka kitna baaki", "aaj kitna becha")
//   - while a card or question is open: yes / no / cancel, a number, a fix ("nahi, teen kilo"),
//     or a known name
// Ignore: everything else (greetings, prices asked by customers, phone calls, the app's own
// voice coming back through the mic). Strict mode: only sentences with the wake word.
import { tokenize, phoneticKey } from './text.js';
import { parseUtterance, parseYesNo } from './parser.js';

const WAKE = new Set(['khata', 'khaata', 'bolkhata', 'likho', 'likh', 'lihaa', 'liha', 'lihaaa', 'note'].map(phoneticKey));
const WAKE_DEV = /^(खाता|खाते|बोलखाता|लिखो|लिख|लिहा)(?=[\s,.!?]|$)[\s,.!?]*/;
const ENTRY = new Set(['sale', 'payment', 'return', 'stock_in', 'udhaar_add', 'correct_last', 'remove', 'set_price', 'remind', 'set_limit', 'not_given', 'show_khata', 'upi_arrival', 'bank_check', 'ask_expiry']);
const KHATA_WORDS = new Set(['udhaar', 'udhar', 'baaki', 'baki', 'hisaab', 'hisab', 'khata', 'becha', 'bikri', 'sale', 'stock', 'jama', 'upi', 'kitna', 'kiti', 'kitne', 'munafa'].map(phoneticKey));
const NO_WORDS = new Set(['nahi', 'nahin', 'nai', 'na', 'nako', 'no', 'radd', 'cancel', 'chhodo', 'rehne'].map(phoneticKey));

const words = (text) => tokenize(text).map((t) => t.key);

// How alike two sentences are (share of the heard words found in the other): catches the
// app hearing its own read-back.
function overlap(heard, said) {
  const a = words(heard);
  const b = new Set(words(said));
  if (!a.length || !b.size) return 0;
  return a.filter((w) => b.has(w)).length / a.length;
}

// -> { accept, text, reason }   text: what to act on (the wake word taken off)
export function hearOrIgnore(heard, state, { pending = null, strict = false, lastSaid = '' } = {}) {
  let text = String(heard || '').trim();
  if (!text) return { accept: false, text, reason: 'empty' };
  if (lastSaid && overlap(text, lastSaid) >= 0.6) return { accept: false, text, reason: 'echo' };
  let woke = false;
  if (WAKE_DEV.test(text)) { text = text.replace(WAKE_DEV, '').trim(); woke = true; }
  else {
    const raw = text.split(/\s+/);
    if (WAKE.has(phoneticKey(raw[0].replace(/[,.!?]/g, '')))) { text = raw.slice(1).join(' ').replace(/^[,\s]+/, ''); woke = true; }
  }
  if (woke) return text ? { accept: true, text, reason: 'wake' } : { accept: false, text, reason: 'wake_only' };
  if (strict) return { accept: false, text, reason: 'no_wake' };

  const keys = words(text);
  if (pending) {
    // A card or a question is open: take answers and fixes, ignore the rest of the shop.
    if (parseYesNo(text).answer) return { accept: true, text, reason: 'answer' };
    if (keys.some((k) => NO_WORDS.has(k))) return { accept: true, text, reason: 'fix' };
    if (/\d/.test(text) || keys.some((k) => /^(ek|do|teen|char|paanch|pachas|sau|hazar)$/.test(k))) return { accept: true, text, reason: 'number' };
    const p = parseUtterance(text, state);
    if (p.customer || (p.lines || []).some((l) => l.itemId)) return { accept: true, text, reason: 'name' };
    return { accept: false, text, reason: 'not_an_answer' };
  }
  if (keys.length < 2) return { accept: false, text, reason: 'too_short' };
  const p = parseUtterance(text, state);
  const named = p.customer?.status === 'matched' || p.customer?.status === 'ambiguous';
  const goods = (p.lines || []).some((l) => l.itemId || l.spoken);
  const money = p.amount != null || p.paidMode === 'amount' || p.paid > 0;
  if (ENTRY.has(p.intent) && (named || goods || money)) return { accept: true, text, reason: 'entry' };
  if (String(p.intent).startsWith('ask_') && (named || keys.some((k) => KHATA_WORDS.has(k)))) return { accept: true, text, reason: 'question' };
  return { accept: false, text, reason: 'chatter' };
}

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
const ENTRY = new Set(['sale', 'payment', 'return', 'stock_in', 'udhaar_add', 'set_price', 'remind', 'set_limit', 'not_given', 'show_khata', 'upi_arrival', 'bank_check']);
// Fixing the last entry needs no name, goods or money: "pichla galat tha hatao".
const FIX = new Set(['correct_last', 'remove']);
// A deal was done: someone took, bought, sold, paid or owes. Goods or money named without one
// of these ("tel bahut mehenga ho gaya", "500 ka chhutta dena") is shop talk, not an entry.
const DEAL = new Set(['liya', 'li', 'liye', 'lia', 'aai', 'aae', 'aaee', 'ayi', 'aya', 'becha', 'bechi', 'beche', 'bika', 'biki', 'diya', 'diye', 'di', 'dia', 'dediya', 'dedo', 'ghetla', 'ghetle', 'ghetli', 'dile', 'dila', 'dili', 'vikla', 'vikle',
  'took', 'bought', 'sold', 'gave', 'paid', 'udhaar', 'udhar', 'cash', 'nakad', 'upi', 'gpay', 'phonepe', 'paytm', 'aaya', 'aaye', 'aayi', 'aala', 'jama', 'wapas', 'vapas', 'return', 'kharida', 'mangaya',
  'likho', 'likh', 'chadhao', 'daalo'].map(phoneticKey));
const TOOK_AWAY = new Set(['gaya', 'gayi', 'gaye', 'gela', 'geli'].map(phoneticKey)); // "le gaya"
const ASKING = new Set(['kitne', 'kitna', 'kitni', 'kahan', 'kaha', 'kyun', 'kyu', 'kab', 'padega', 'padegi'].map(phoneticKey));
const KHATA_WORDS = new Set(['udhaar', 'udhar', 'baaki', 'baki', 'hisaab', 'hisab', 'khata', 'becha', 'bika', 'bikri', 'sale', 'stock', 'jama', 'upi', 'munafa', 'gala', 'galla', 'kamai', 'dhanda', 'grahak'].map(phoneticKey));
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
  const money = p.amount != null || p.paidMode === 'amount' || p.paid > 0 || /\d/.test(text);
  if (FIX.has(p.intent)) return { accept: true, text, reason: 'fix' };
  const deal = keys.some((k, i) => DEAL.has(k) || (TOOK_AWAY.has(k) && ['le', 'lekar', 'ghevun'].map(phoneticKey).includes(keys[i - 1])));
  const asking = keys.some((k) => ASKING.has(k));
  // An entry: a known customer named, or a deal word with goods, money or a name, and no question.
  if (!asking && (ENTRY.has(p.intent) || p.intent === 'unknown') && ((named && (goods || money || deal)) || (deal && (goods || money || p.customer)))) {
    return { accept: true, text, reason: 'entry' };
  }
  if (String(p.intent).startsWith('ask_') && (named || keys.some((k) => KHATA_WORDS.has(k)))) return { accept: true, text, reason: 'question' };
  return { accept: false, text, reason: 'chatter' };
}

// ---------- a stream of speech (hands-free) ----------
// In a shop a sentence comes in pieces: "Sunita ne..." (someone else talks) "...do kilo chawal
// liya". And it gets said twice when the other person did not hear. The ear:
//   - joins a piece that looks like the start of an entry with what comes next (within 6 s),
//     even if other talk came in between;
//   - drops an entry heard again within 30 s (a repeat, not a second sale);
//   - passes everything else to hearOrIgnore.
const HOLD_MS = 6000;
const REPEAT_MS = 30000;
const LEDGER_WORDS = new Set(['liya', 'li', 'liye', 'diya', 'di', 'diye', 'udhaar', 'udhar', 'wapas', 'vapas', 'aaya', 'aayi', 'gaya', 'becha', 'kilo', 'packet', 'litre', 'rupaye', 'rupay', 'upi', 'cash', 'ghetla', 'ghetle', 'dile', 'dila'].map(phoneticKey));

// Who, what and how much: two sentences with the same signature are the same entry.
function signature(text, state) {
  const p = parseUtterance(text, state);
  const lines = (p.lines || []).map((l) => `${l.itemId || l.spoken || ''}:${l.q ?? ''}`).sort().join(',');
  return [p.intent, p.customer?.id || '', lines, p.amount ?? '', p.paid ?? ''].join('|');
}

function looksLikeStart(text, state) {
  const p = parseUtterance(text, state);
  if (p.customer || (p.lines || []).length || p.amount != null) return true;
  return words(text).some((k) => LEDGER_WORDS.has(k));
}

export function createEar({ now = () => Date.now() } = {}) {
  let held = null; // { text, at }
  const recent = []; // { sig, at }
  return {
    hear(segment, state, opts = {}) {
      const t = now();
      if (held && t - held.at > HOLD_MS) held = null;
      const alone = hearOrIgnore(segment, state, opts);
      const joined = held ? hearOrIgnore(`${held.text} ${segment}`, state, opts) : null;
      let verdict = joined?.accept ? joined : alone;
      if (verdict.accept && joined?.accept && alone.accept) {
        // Both work: keep the piece alone if the held start was a different entry.
        verdict = joined.text.length > alone.text.length && signature(alone.text, state) !== signature(joined.text, state) ? joined : alone;
      }
      if (verdict.accept) {
        held = null;
        if (!opts.pending) {
          const sig = signature(verdict.text, state);
          while (recent.length && t - recent[0].at > REPEAT_MS) recent.shift();
          if (recent.some((r) => r.sig === sig)) return { accept: false, text: verdict.text, reason: 'repeat' };
          recent.push({ sig, at: t });
        }
        return verdict;
      }
      // Not an entry yet: keep the start of one for the next piece; let other talk pass by.
      if (words(segment).length > 5) held = null; // long other talk: the half-sentence was not finished
      if (alone.reason !== 'echo' && looksLikeStart(segment, state)) {
        held = { text: held ? `${held.text} ${segment}` : segment, at: t };
        return { accept: false, text: segment, reason: 'held' };
      }
      return alone;
    },
    forget() { held = null; recent.length = 0; },
  };
}

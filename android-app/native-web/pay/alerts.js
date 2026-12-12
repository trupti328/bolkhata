// Reads one payment alert, as the phone showed it, into money that came in:
//   { key, app, at, amount (paise), payer (name or UPI id, or null), text }
// or null when it isn't money coming in (money going out, a payment request,
// an offer, a bill reminder, or anything unclear).
//
// These are the words payment messages use, in English, Hindi and Marathi. The
// test texts in pay-test are written in the usual shapes; add real alerts from
// a shop's phone to the tests as they are collected.

// An amount: ₹120, Rs.120, Rs 1,250.50, INR 120, रु 120; or 120 rupees / 120 रुपये.
const BEFORE = /(?:₹|\brs\.?|\binr\b|रु\.?)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i;
const AFTER = /([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:rupees|rupaye|रुपये|रुपए)/i;

// Money in: "received", "credited", "paid you", "added to your", "प्राप्त", "जमा", "मिले".
const IN = /\breceived\b|\bcredited\b|\bpaid you\b|\bsent you\b|\badded to (?:your|a\/c)|\bdeposited\b|प्राप्त|जमा|मिले|मिळाले|\bprapt\b/i;
// Money out, or not money at all yet: these always win over the words above.
const NOT_IN = /\bdebited\b|\bpaid to\b|\bsent to\b|\byou paid\b|\byou sent\b|\bspent\b|\bwithdrawn\b|\bdeducted\b|\btransferred to\b|\brequest(?:ed|s)?\b|\bcollect\b|\bcashback\b|\boffer\b|\bwin\b|\breward\b|\bdue\b|\bfailed\b|\bdeclined\b|\breversed\b|\brefund\b|डेबिट|कटे|भेजे/i;

// Who paid: "from Sunita Deshmukh", "by VPA sunita@okicici", "Sunita Deshmukh paid you".
const FROM = /\bfrom\s+(?:vpa\s+)?(.+?)(?=\s+(?:via|on|to|in|at|ref|upi|for|-)\b|[.,;:()\n|]|$)/i;
const BY = /\bby\s+(?:vpa\s+)?(.+?)(?=\s+(?:via|on|to|in|at|ref|upi|for|-)\b|[.,;:()\n|]|$)/i;
const PAID_YOU = /^(.+?)\s+(?:has\s+)?(?:paid|sent)\s+you\b/i;

function amountOf(text) {
  const m = text.match(BEFORE) || text.match(AFTER);
  if (!m) return null;
  const rupees = Number(m[1].replace(/,/g, ''));
  return rupees > 0 ? Math.round(rupees * 100) : null;
}

// "SUNITA DESHMUKH" -> "Sunita Deshmukh"; UPI ids and numbers stay as they are.
function tidy(name) {
  let n = String(name || '').replace(/\s+/g, ' ').trim().replace(/^(?:mr|mrs|ms|shri|smt)\.?\s+/i, '');
  if (!n || /\d{4,}|x{3,}/i.test(n) || n.length > 40) return /@/.test(n) ? n : null;
  if (/@/.test(n)) return n;
  if (n === n.toUpperCase()) n = n.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  return n;
}

function payerOf(text, title) {
  for (const [re, src] of [[PAID_YOU, title], [PAID_YOU, text], [FROM, text], [FROM, title], [BY, text]]) {
    const m = String(src || '').match(re);
    const name = m && tidy(m[1]);
    if (name) return name;
  }
  return null;
}

export function parseAlert(raw) {
  if (!raw) return null;
  const title = String(raw.title || '');
  const body = String(raw.text || '');
  const text = `${title} ${body}`.replace(/\s+/g, ' ').trim();
  if (NOT_IN.test(text) || !IN.test(text)) return null;
  const amount = amountOf(text);
  if (!amount) return null;
  return {
    key: String(raw.key || `${raw.package}|${raw.at}|${text}`),
    app: String(raw.app || raw.package || ''),
    at: Number(raw.at) || 0,
    amount,
    payer: payerOf(body, title),
    text,
    test: raw.package === 'com.bolkhata.app',
  };
}

// All alerts that are money in, each once, oldest first.
export function moneyIn(raws) {
  const seen = new Set();
  const out = [];
  for (const raw of raws || []) {
    const a = parseAlert(raw);
    if (!a) continue;
    const id = `${a.app}|${a.amount}|${a.payer}|${Math.round(a.at / 60000)}`; // one alert, posted twice
    if (seen.has(a.key) || seen.has(id)) continue;
    seen.add(a.key);
    seen.add(id);
    out.push(a);
  }
  return out.sort((x, y) => x.at - y.at);
}

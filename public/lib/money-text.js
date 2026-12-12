// Reading amounts and payer names out of payment text: bank SMS, payment-app
// alerts and soundbox announcements. Shared by sms.js, alerts.js and soundbox.js.
// Amounts come back in paise, the same as the ledger.

const AMOUNT_BEFORE = /(?:₹|\brs\.?|\binr)\s*([\d,]+(?:\.\d{1,2})?)/i;
const AMOUNT_AFTER = /([\d,]+(?:\.\d{1,2})?)\s*(?:rs\b|rupees?\b|rupaye\b|rupaiye\b|rupay\b|रुपये|रुपए|रूपये|₹)/i;

export function amountIn(text) {
  const s = String(text || '');
  const m = s.match(AMOUNT_BEFORE) || s.match(AMOUNT_AFTER);
  if (!m) return null;
  const value = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) : null;
}

// "from RAMESH GUPTA", "by ramesh@okaxis", "received from Sunita Deshmukh via UPI".
export function payerIn(text) {
  const s = String(text || '');
  // Only the sender's UPI ID ("from VPA ramesh@okaxis"), never the shop's own ("credited to shop@ybl").
  const vpa = s.match(/\b(?:from|by)\s+(?:vpa\s+)?([a-z][a-z0-9._-]{1,40})@[a-z]{2,20}\b/i);
  const named = s.match(/\b(?:from|by)\s+(?:vpa\s+)?([A-Za-z][A-Za-z.]*(?:\s+[A-Za-z][A-Za-z.]*){0,3})/i);
  const stop = /^(?:upi|vpa|a\/c|ac|account|your|the|on|via|ref|imps|neft|mr|mrs|ms)$/i;
  if (vpa) return tidy(vpa[1].replace(/[._-]+/g, ' ').replace(/\d+/g, '').trim()); // a UPI ID is the surest name
  // Google Pay and PhonePe put the name first: "Sunita Deshmukh paid you ₹250", "Ramesh has sent you ₹38".
  const first = s.match(/^\s*([A-Za-z][A-Za-z.]*(?:\s+[A-Za-z][A-Za-z.]*){0,3})\s+(?:has\s+)?(?:paid|sent)\s+you\b/i);
  if (first) return tidy(first[1]);
  if (named) {
    const words = named[1].split(/\s+/).filter((w) => !stop.test(w) && w.length > 1);
    const cut = words.findIndex((w) => /^(?:on|via|upi|ref|to|in|at|for)$/i.test(w));
    const name = (cut >= 0 ? words.slice(0, cut) : words).join(' ').replace(/\.$/, '');
    if (name && !name.includes('@')) return tidy(name);
  }
  return null;
}

const tidy = (name) => name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).trim() || null;

// Does a payer name from an alert or SMS fit this customer? First names are enough.
export function payerMatches(payer, customerName) {
  if (!payer || !customerName) return false;
  const a = payer.toLowerCase().split(/\s+/);
  const b = customerName.toLowerCase().split(/\s+/);
  return a[0] === b[0] || (a.length > 1 && b.length > 1 && a[a.length - 1] === b[b.length - 1] && a[0][0] === b[0][0]);
}

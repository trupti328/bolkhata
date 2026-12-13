// Vercel: POST /api/log. The app reports sentences it could not read, and cards the shop
// had to fix or cancel, so the parser can be taught them (read them with `vercel logs`).
// Nothing is stored here; each report is one line in the function log.
import { allowedOrigin, cors } from './_origin.js';

const tries = new Map();
const tooMany = (ip, now = Date.now()) => {
  const recent = (tries.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  recent.push(now);
  tries.set(ip, recent);
  if (tries.size > 5000) tries.clear();
  return recent.length > 60;
};
const cut = (v, n = 300) => (typeof v === 'string' ? v.slice(0, n) : v);

export default function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (cors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  if (!allowedOrigin(req)) return res.status(403).json({ ok: false });
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (tooMany(ip)) return res.status(429).json({ ok: false });
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
  if (!b || typeof b.kind !== 'string') return res.status(400).json({ ok: false });
  const line = {
    miss: cut(b.kind, 30), heard: cut(b.heard), reply: cut(b.reply), lang: cut(b.lang, 5),
    intent: cut(b.intent, 30), fields: Array.isArray(b.fields) ? b.fields.slice(0, 10).map((f) => cut(f, 20)) : undefined,
    ai: b.ai === true ? true : undefined, rules: cut(b.rules, 200), aiRead: cut(b.aiRead, 200), version: cut(b.version, 20), app: cut(b.app, 10),
  };
  console.log(`[bolkhata-miss] ${JSON.stringify(line)}`);
  return res.status(200).json({ ok: true });
}

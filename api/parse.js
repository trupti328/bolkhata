// Vercel: the AI fallback (POST /api/parse), the same as server.js. The key stays on Vercel
// (GEMINI_API_KEY, LLM_API_KEY or GROQ_API_KEY under Environment Variables), never in the page.
//
// It is a public address, so it only answers this app's own pages, and each visitor gets a
// limited number of tries (kept per server instance: a brake, not a guarantee).
import { llmConfigured, parseWithLlm } from '../llm.js';
import { allowedOrigin, cors } from './_origin.js';

const LIMIT = 200; // tries per visitor (a venue's Wi-Fi puts everyone on one address)
const WINDOW_MS = 10 * 60 * 1000; // in 10 minutes
const tries = new Map();

function tooMany(ip, now = Date.now()) {
  const recent = (tries.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  tries.set(ip, recent);
  if (tries.size > 5000) tries.clear();
  return recent.length > LIMIT;
}

// A browser always says which page sent the request; only our own pages and the Android app may ask.
const fromOurPage = (req) => Boolean(allowedOrigin(req));

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (cors(req, res)) return undefined;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, reason: 'method_not_allowed' });
  if (!fromOurPage(req)) return res.status(403).json({ ok: false, reason: 'not_allowed' });
  if (!llmConfigured()) return res.status(200).json({ ok: false, reason: 'key_not_set' });
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (tooMany(ip)) return res.status(429).json({ ok: false, reason: 'too_many' });

  const payload = typeof req.body === 'string' ? safeJson(req.body) : req.body;
  const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
  if (!text || text.length > 500) return res.status(400).json({ ok: false, reason: 'bad_text' });
  try {
    const result = await parseWithLlm(text, payload.context || {});
    return res.status(200).json({ ok: true, result });
  } catch (err) {
    console.error('[llm] parse failed:', err.message);
    return res.status(200).json({ ok: false, reason: 'llm_failed' });
  }
}

function safeJson(s) {
  try { return JSON.parse(s); } catch { return null; }
}

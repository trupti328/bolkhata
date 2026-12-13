// Vercel: POST /api/speak {text, lang} -> spoken audio (mp3), for the "AI voice" in Settings.
// OpenRouter's text-to-speech (/api/v1/audio/speech) with OPENROUTER_API_KEY. The voice model
// is TTS_MODEL, or Fish Audio S3 Pro (free), then HeyGen Voice Turbo (free) if that fails.
// The app falls back to the phone's own voice when this is slow, offline or not set.
import { allowedOrigin, cors } from './_origin.js';

const MODELS = () => (process.env.TTS_MODEL || 'fish-audio/s3-pro:free,heygen/heygen-voice-1-turbo:free').split(',').map((m) => m.trim()).filter(Boolean);
const tries = new Map();
const tooMany = (ip, now = Date.now()) => {
  const recent = (tries.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  recent.push(now);
  tries.set(ip, recent);
  if (tries.size > 5000) tries.clear();
  return recent.length > 120;
};

export async function speakWithOpenRouter(text, { fetchImpl = fetch, timeoutMs = 6000 } = {}) {
  const key = (process.env.OPENROUTER_API_KEY || '').trim();
  if (!key) throw new Error('key_not_set');
  let last = new Error('no_model');
  for (const model of MODELS()) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl('https://openrouter.ai/api/v1/audio/speech', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, input: text, response_format: 'mp3' }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`${model}_http_${res.status}`);
      const audio = Buffer.from(await res.arrayBuffer());
      if (audio.length < 200) throw new Error(`${model}_empty`);
      return { audio, model };
    } catch (err) {
      console.error('[tts]', err.message);
      last = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw last;
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (cors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  if (!allowedOrigin(req)) return res.status(403).json({ ok: false });
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (tooMany(ip)) return res.status(429).json({ ok: false });
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
  const text = typeof b?.text === 'string' ? b.text.trim() : '';
  if (!text || text.length > 400) return res.status(400).json({ ok: false, reason: 'bad_text' });
  try {
    const { audio, model } = await speakWithOpenRouter(text);
    res.setHeader('content-type', 'audio/mpeg');
    res.setHeader('x-voice-model', model);
    return res.status(200).send(audio);
  } catch (err) {
    return res.status(502).json({ ok: false, reason: String(err.message).slice(0, 80) });
  }
}

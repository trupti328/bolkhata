// Vercel: GET /api/health tells the app whether the AI is on.
// GET /api/health?check=1 also tries each AI key once with one test sentence and says which
// answered and how fast (never the keys themselves). At most once a minute per server.
import { llmConfigured, parseWithLlm, providers } from '../llm.js';
import { cors } from './_origin.js';
import { speakWithOpenRouter } from './speak.js';

let lastCheck = 0;
const SAMPLE = 'Sunita ne 2 kilo chawal liya, udhaar';
const CONTEXT = { customers: [{ id: 'c1', name: 'Sunita Deshmukh', local: 'सुनीता देशमुख' }], items: [{ id: 'i1', unit: 'kg', names: ['chawal', 'Rice', 'चावल', 'तांदूळ'] }] };

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (cors(req, res)) return;
  const body = { ok: true, llm: llmConfigured(), providers: providers().map(([name]) => name) };
  const wantCheck = /[?&]check=1\b/.test(req.url || '') || req.query?.check === '1';
  if (wantCheck && Date.now() - lastCheck > 60_000) {
    lastCheck = Date.now();
    body.check = {};
    for (const [name] of providers()) {
      const t0 = Date.now();
      try {
        const r = await parseWithLlm(SAMPLE, CONTEXT, { only: name, timeoutMs: 8000 });
        body.check[name] = { ok: true, ms: Date.now() - t0, intent: r.intent ?? null };
      } catch (err) {
        body.check[name] = { ok: false, ms: Date.now() - t0, error: String(err.message || err).slice(0, 80) };
      }
    }
    if (process.env.OPENROUTER_API_KEY) {
      const t0 = Date.now();
      try {
        const { audio, model } = await speakWithOpenRouter('नमस्ते, सुनीता देशमुख का 120 रुपये बाकी है।', { timeoutMs: 8000 });
        body.check.voice = { ok: true, ms: Date.now() - t0, model, bytes: audio.length };
      } catch (err) {
        body.check.voice = { ok: false, ms: Date.now() - t0, error: String(err.message || err).slice(0, 80) };
      }
    }
  } else if (wantCheck) body.check = 'wait a minute between checks';
  res.status(200).json(body);
}

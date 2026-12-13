// Vercel: the same /api/health answer as server.js, so the app knows whether the AI fallback is on.
import { llmConfigured } from '../llm.js';
import { cors } from './_origin.js';

export default function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (cors(req, res)) return;
  res.status(200).json({ ok: true, llm: llmConfigured() });
}

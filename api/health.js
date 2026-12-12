// Vercel: the same /api/health answer as server.js, so the app knows whether the AI fallback is on.
import { llmConfigured } from '../llm.js';

export default function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  res.status(200).json({ ok: true, llm: llmConfigured() });
}

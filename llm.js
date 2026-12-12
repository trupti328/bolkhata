// Optional AI reader on the server, for sentences the built-in parser could not read.
// The prompt, the answer's shape and the provider calls live in public/lib/llm-core.js,
// shared with the browser (where the owner can paste their own key in Settings).
// Providers, tried in this order (free keys work for both):
//   1. Google Gemini   GEMINI_API_KEY (or LLM_API_KEY), an AI Studio key; GEMINI_MODEL / LLM_MODEL
//   2. Groq            GROQ_API_KEY; GROQ_MODEL (e.g. a Qwen model from the Groq console)
// With no key at all the server says "key_not_set" and the app works as before.
import { askGemini, askGroq, DEFAULT_GEMINI_MODEL, DEFAULT_GROQ_MODEL } from './public/lib/llm-core.js';

const TIMEOUT_MS = 2000; // per provider; the app waits up to 5.5 s for both

const env = (...names) => names.map((n) => (process.env[n] || '').trim()).find(Boolean) || '';
const geminiKey = () => env('GEMINI_API_KEY', 'LLM_API_KEY');
const groqKey = () => env('GROQ_API_KEY');

export function llmConfigured() {
  return Boolean(geminiKey() || groqKey());
}

const model = () => env('GEMINI_MODEL', 'LLM_MODEL') || DEFAULT_GEMINI_MODEL;
const groqModel = () => env('GROQ_MODEL') || DEFAULT_GROQ_MODEL;

// Try each provider that has a key; the first good answer wins. fetchImpl is replaceable for tests.
export async function parseWithLlm(text, context = {}, { fetchImpl = fetch, timeoutMs = TIMEOUT_MS } = {}) {
  const tries = [];
  if (geminiKey()) tries.push(['gemini', () => askGemini(text, context, { key: geminiKey(), model: model(), fetchImpl, timeoutMs })]);
  if (groqKey()) tries.push(['groq', () => askGroq(text, context, { key: groqKey(), model: groqModel(), fetchImpl, timeoutMs })]);
  let lastError = new Error('key_not_set');
  for (const [provider, attempt] of tries) {
    try {
      return { ...(await attempt()), provider };
    } catch (err) {
      console.error(`[llm] ${provider} failed:`, err.message);
      lastError = err;
    }
  }
  throw lastError;
}

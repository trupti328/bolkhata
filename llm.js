// The AI reader on the server. The app sends every new sentence here first (when online);
// its own rule reader cross-checks the answer and takes over when the AI is slow or down.
// The prompt, the answer's shape and the provider calls live in public/lib/llm-core.js.
// Providers, tried in this order; the first good answer wins (each one is a fallback):
//   1. Gemini      GEMINI_API_KEY (or LLM_API_KEY); GEMINI_MODEL / LLM_MODEL (fastest on the live check, 0.7 s)
//   2. Groq        GROQ_API_KEY; GROQ_MODEL (1.4 s)
//   3. OpenRouter  OPENROUTER_API_KEY; OPENROUTER_MODEL (a free model by default)
// With no key at all the server says "key_not_set" and the app's own reader does everything.
import { askGemini, askGroq, askOpenRouter, DEFAULT_GEMINI_MODEL, DEFAULT_GROQ_MODEL, DEFAULT_OPENROUTER_MODEL } from './public/lib/llm-core.js';

const env = (...names) => names.map((n) => (process.env[n] || '').trim()).find(Boolean) || '';

// name, key, and the call; each provider gets its own time limit.
export function providers() {
  return [
    ['gemini', env('GEMINI_API_KEY', 'LLM_API_KEY'), (text, context, o) => askGemini(text, context, { key: env('GEMINI_API_KEY', 'LLM_API_KEY'), model: env('GEMINI_MODEL', 'LLM_MODEL') || DEFAULT_GEMINI_MODEL, timeoutMs: 1800, ...o })],
    ['groq', env('GROQ_API_KEY'), (text, context, o) => askGroq(text, context, { key: env('GROQ_API_KEY'), model: env('GROQ_MODEL') || DEFAULT_GROQ_MODEL, timeoutMs: 2000, ...o })],
    ['openrouter', env('OPENROUTER_API_KEY'), (text, context, o) => askOpenRouter(text, context, { key: env('OPENROUTER_API_KEY'), model: env('OPENROUTER_MODEL') || DEFAULT_OPENROUTER_MODEL, timeoutMs: 2500, ...o })],
  ].filter(([, key]) => key);
}

export function llmConfigured() {
  return providers().length > 0;
}

// Try each provider that has a key; the first good answer wins. fetchImpl is replaceable for tests.
export async function parseWithLlm(text, context = {}, { fetchImpl = fetch, timeoutMs, only = null } = {}) {
  let lastError = new Error('key_not_set');
  for (const [provider, , ask] of providers()) {
    if (only && provider !== only) continue;
    try {
      return { ...(await ask(text, context, { fetchImpl, ...(timeoutMs ? { timeoutMs } : {}) })), provider };
    } catch (err) {
      console.error(`[llm] ${provider} failed:`, err.message);
      lastError = err;
    }
  }
  throw lastError;
}

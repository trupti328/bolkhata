// Optional LLM fallback. Not built yet, this is a placeholder.
// The app never needs it: without LLM_API_KEY the server reports
// "key_not_set" and the built-in parser handles every sentence it can.

export function llmConfigured() {
  return Boolean(process.env.LLM_API_KEY && process.env.LLM_API_KEY.trim());
}

export async function parseWithLlm() {
  throw new Error('LLM fallback is not implemented yet');
}

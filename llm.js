// Optional LLM fallback. This file is a stub until task F1.
// The app never needs it: without ANTHROPIC_API_KEY the server reports
// "key_not_set" and the built-in parser handles every sentence it can.

export function llmConfigured() {
  return Boolean(process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY.trim());
}

export async function parseWithLlm() {
  throw new Error('LLM fallback is not implemented yet');
}

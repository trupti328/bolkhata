// The AI reader, shared by the server (llm.js, keys from .env) and the browser
// (the owner's own key, kept only on that phone). It never does money maths and never
// saves anything: it may only name customers and items from the shop's own lists (by id),
// quantities as spoken, and how the customer paid. The app checks every id (ai.js fromAi),
// prices the entry with its own code, reads it back, and saves only after "haan".

export const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta/models';
export const GROQ_API = 'https://api.groq.com/openai/v1/chat/completions';
// Google's alias for its current Flash-Lite model: fast enough for a live card (the full Flash
// thinks for over 8 s); fixed names like gemini-2.5-flash get retired.
export const DEFAULT_GEMINI_MODEL = 'gemini-flash-lite-latest';
export const DEFAULT_GROQ_MODEL = 'qwen/qwen3.8-27b';
export const OPENROUTER_API = 'https://openrouter.ai/api/v1/chat/completions';
// Free models are often busy (HTTP 429): OpenRouter tries the next one in the list itself.
export const DEFAULT_OPENROUTER_MODEL = 'google/gemma-4-31b-it:free,nvidia/nemotron-3.5-lightning:free,google/gemma-4-26b-a4b-it:free';

// The answer's shape. Gemini is asked for exactly this JSON and nothing else.
export const SCHEMA = {
  type: 'OBJECT',
  properties: {
    intent: { type: 'STRING', enum: ['sale', 'payment', 'udhaar_add', 'stock_in', 'ask_balance', 'unknown'] },
    customerId: { type: 'STRING', nullable: true },
    lines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          itemId: { type: 'STRING' },
          quantity: { type: 'NUMBER', nullable: true },
          unit: { type: 'STRING', enum: ['kg', 'g', 'litre', 'ml', 'piece', 'packet', 'dozen'], nullable: true },
          rupees: { type: 'NUMBER', nullable: true },
        },
        required: ['itemId'],
      },
    },
    paid: { type: 'STRING', enum: ['all', 'none', 'amount', 'unknown'] },
    paidRupees: { type: 'NUMBER', nullable: true },
    via: { type: 'STRING', enum: ['upi', 'cash', 'unknown'] },
    amountRupees: { type: 'NUMBER', nullable: true },
  },
  required: ['intent', 'lines', 'paid', 'via'],
};

export function prompt(text, context) {
  const customers = (context.customers || []).slice(0, 300).map((c) => `${c.id}: ${c.name}${c.local ? ` / ${c.local}` : ''}`).join('\n');
  const items = (context.items || []).slice(0, 400).map((i) => `${i.id}: ${i.names.join(' / ')} (${i.unit})`).join('\n');
  return [
    'You read one sentence spoken at the counter of an Indian kirana shop (Hindi, Marathi, English or a mix, in any script).',
    'Fill the JSON. Use ONLY ids from the lists below; if a person or item is not in a list, leave it out.',
    'Never compute totals or prices. Copy numbers as spoken (quantity of goods, rupees paid).',
    'intent: sale = goods taken; payment = customer paid money against udhaar; udhaar_add = money owed with no goods;',
    'stock_in = goods arriving at the shop; ask_balance = asking how much a customer owes; unknown = anything else.',
    'paid: all = fully paid now, none = all on udhaar, amount = part paid (put it in paidRupees), unknown = not said.',
    'rupees on a line = "50 rupaye ka doodh" (money worth of goods) when no quantity is said.',
    'amountRupees = the money for a payment or udhaar_add.',
    '',
    `Customers:\n${customers || '(none)'}`,
    '',
    `Items:\n${items || '(none)'}`,
    '',
    `Sentence: ${text}`,
  ].join('\n');
}

export async function withTimeout(timeoutMs, run) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

// Groq and OpenRouter speak the OpenAI chat format. They get the same prompt plus the JSON shape in words.
export function askGroq(text, context, { key, model = DEFAULT_GROQ_MODEL, fetchImpl = fetch, timeoutMs = 2000 }) {
  return askChat(GROQ_API, 'groq', text, context, { key, model, fetchImpl, timeoutMs, json: true });
}

// OpenRouter's free models (no JSON mode on every one: the answer is cut out of the text).
export function askOpenRouter(text, context, { key, model = DEFAULT_OPENROUTER_MODEL, fetchImpl = fetch, timeoutMs = 4000 }) {
  return askChat(OPENROUTER_API, 'openrouter', text, context, { key, model, fetchImpl, timeoutMs, json: false });
}

function askChat(url, name, text, context, { key, model, fetchImpl, timeoutMs, json }) {
  return withTimeout(timeoutMs, async (signal) => {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        // "a,b,c": OpenRouter falls back through the list (models); others take one name.
        ...(model.includes(',') ? { model: model.split(',')[0].trim(), models: model.split(',').map((m) => m.trim()).filter(Boolean) } : { model }),
        temperature: 0,
        ...(json ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: `Answer with one JSON object only, matching this schema: ${JSON.stringify(SCHEMA)}` },
          { role: 'user', content: prompt(text, context) },
        ],
      }),
      signal,
    });
    if (!res.ok) throw new Error(`${name}_http_${res.status}`);
    const body = await res.json();
    const raw = body?.choices?.[0]?.message?.content;
    if (!raw) throw new Error(`${name}_empty`);
    // Qwen may "think" first (<think>…</think>): keep only the JSON object after that.
    const answer = raw.includes('</think>') ? raw.slice(raw.lastIndexOf('</think>') + 8) : raw;
    return JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1));
  });
}

export function askGemini(text, context, { key, model = DEFAULT_GEMINI_MODEL, fetchImpl = fetch, timeoutMs = 2000 }) {
  return withTimeout(timeoutMs, async (signal) => {
    const res = await fetchImpl(`${GEMINI_API}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt(text, context) }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA },
      }),
      signal,
    });
    if (!res.ok) throw new Error(`gemini_http_${res.status}`);
    const body = await res.json();
    const raw = body?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!raw) throw new Error('gemini_empty');
    return JSON.parse(raw);
  });
}

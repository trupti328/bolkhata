// Optional AI fallback, used only for sentences the built-in parser
// could not read. It never does money maths and never saves anything:
//   - it may only name customers and items from the shop's own lists (by id),
//     quantities as spoken, and how the customer paid;
//   - the app checks every id, prices the entry with its own code, reads it back,
//     and saves only after "haan".
// Providers, tried in this order (free keys work for both):
//   1. Google Gemini   GEMINI_API_KEY (or LLM_API_KEY), an AI Studio key; GEMINI_MODEL / LLM_MODEL
//   2. Groq            GROQ_API_KEY; GROQ_MODEL (e.g. a Qwen model from the Groq console)
// With no key at all the server says "key_not_set" and the app works as before.

const API = 'https://generativelanguage.googleapis.com/v1beta/models';
const GROQ_API = 'https://api.groq.com/openai/v1/chat/completions';
const TIMEOUT_MS = 2000; // per provider; the app waits up to 5.5 s for both

const env = (...names) => names.map((n) => (process.env[n] || '').trim()).find(Boolean) || '';
const geminiKey = () => env('GEMINI_API_KEY', 'LLM_API_KEY');
const groqKey = () => env('GROQ_API_KEY');

export function llmConfigured() {
  return Boolean(geminiKey() || groqKey());
}

const model = () => env('GEMINI_MODEL', 'LLM_MODEL') || 'gemini-2.5-flash';
const groqModel = () => env('GROQ_MODEL') || 'qwen/qwen3.8-27b'; // the Qwen 27B Jarvis used on Groq (Sep 2026)

// The answer's shape. Gemini is asked for exactly this JSON and nothing else.
const SCHEMA = {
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

function prompt(text, context) {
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

// Try each provider that has a key; the first good answer wins. fetchImpl is replaceable for tests.
export async function parseWithLlm(text, context = {}, { fetchImpl = fetch, timeoutMs = TIMEOUT_MS } = {}) {
  const tries = [];
  if (geminiKey()) tries.push(['gemini', () => askGemini(text, context, fetchImpl, timeoutMs)]);
  if (groqKey()) tries.push(['groq', () => askGroq(text, context, fetchImpl, timeoutMs)]);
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

async function withTimeout(timeoutMs, run) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

// Groq speaks the OpenAI chat format. It gets the same prompt plus the JSON shape in words.
function askGroq(text, context, fetchImpl, timeoutMs) {
  return withTimeout(timeoutMs, async (signal) => {
    const res = await fetchImpl(GROQ_API, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${groqKey()}` },
      body: JSON.stringify({
        model: groqModel(),
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: `Answer with one JSON object only, matching this schema: ${JSON.stringify(SCHEMA)}` },
          { role: 'user', content: prompt(text, context) },
        ],
      }),
      signal,
    });
    if (!res.ok) throw new Error(`groq_http_${res.status}`);
    const body = await res.json();
    const raw = body?.choices?.[0]?.message?.content;
    if (!raw) throw new Error('groq_empty');
    // Qwen may "think" first (<think>…</think>): keep only the JSON object after that.
    const answer = raw.includes('</think>') ? raw.slice(raw.lastIndexOf('</think>') + 8) : raw;
    return JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1));
  });
}

function askGemini(text, context, fetchImpl, timeoutMs) {
  return withTimeout(timeoutMs, async (signal) => {
    const res = await fetchImpl(`${API}/${encodeURIComponent(model())}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': geminiKey() },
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

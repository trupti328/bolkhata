// The AI fallback: what comes back from Gemini is checked against the shop, then goes
// through the same pricing, read-back and "haan" as any spoken sentence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiContext, fromAi } from '../public/lib/ai.js';
import { respondParsed, respond } from '../public/lib/dialog.js';
import { buildSampleState } from '../public/lib/seed.js';
import { balanceOf } from '../public/lib/ledger.js';
import { parseWithLlm } from '../llm.js';

const NOW = new Date(2026, 11, 13, 15, 0, 0);
const shop = () => buildSampleState(NOW);
const id = (s, name) => s.customers.find((c) => c.name === name).id;
const itemId = (s, key) => s.items.find((i) => i.key === key).id;

test('context lists customers and items by id, nothing else', () => {
  const c = aiContext(shop());
  assert.ok(c.customers.length > 5 && c.items.length > 5);
  assert.deepEqual(Object.keys(c.customers[0]).sort(), ['id', 'local', 'name']);
});

test('an AI answer becomes a normal entry: priced by the ledger, read back, saved only after haan', () => {
  const s = shop();
  const sunita = id(s, 'Sunita Deshmukh');
  // Gemini claims nothing about money except "all on udhaar"; the price comes from the shop.
  const p = fromAi({ intent: 'sale', customerId: sunita, lines: [{ itemId: itemId(s, 'tel'), quantity: 1, unit: 'packet' }], paid: 'none', via: 'unknown' }, s);
  const out = respondParsed(s, 'Sunita bai ko tel diya khate mein', p, { now: NOW, lang: 'hi' });
  assert.match(out.say, /^AI से समझा, जाँच लीजिए: सुनीता देशमुख: तेल 1 पैकेट। कुल 250, पूरा उधार। सही है\?/);
  assert.equal(out.state.entries.length, s.entries.length, 'nothing saved yet');
  const saved = respond(out.state, out.pending, 'haan', { now: NOW, lang: 'hi' });
  assert.equal(balanceOf(saved.state, sunita) - balanceOf(s, sunita), 25000);
});

test('unknown ids, bad numbers or missing people are refused, never guessed', () => {
  const s = shop();
  assert.equal(fromAi({ intent: 'sale', customerId: null, lines: [{ itemId: 'made-up', quantity: 1 }], paid: 'all', via: 'cash' }, s), null);
  assert.equal(fromAi({ intent: 'payment', customerId: 'nobody', lines: [], paid: 'unknown', via: 'unknown', amountRupees: 100 }, s), null);
  assert.equal(fromAi({ intent: 'unknown', lines: [], paid: 'unknown', via: 'unknown' }, s), null);
  assert.equal(fromAi('not json', s), null);
  // A negative or zero quantity is treated as "not said", so the app asks.
  const p = fromAi({ intent: 'sale', customerId: null, lines: [{ itemId: itemId(s, 'maggi'), quantity: -2 }], paid: 'all', via: 'cash' }, s);
  assert.equal(p.lines[0].q, null);
});

test('llm.js sends the sentence with a JSON schema and returns the parsed JSON', async () => {
  process.env.LLM_API_KEY = 'test-key';
  let sent;
  const fakeFetch = async (url, init) => {
    sent = { url, init: JSON.parse(init.body), key: init.headers['x-goog-api-key'] };
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"intent":"payment","customerId":"c1","lines":[],"paid":"unknown","via":"upi","amountRupees":120}' }] } }] }) };
  };
  const out = await parseWithLlm('Sunita ne GPay se ek sau bees bheje', { customers: [{ id: 'c1', name: 'Sunita' }], items: [] }, { fetchImpl: fakeFetch });
  assert.equal(out.amountRupees, 120);
  assert.match(sent.url, /:generateContent$/);
  assert.equal(sent.key, 'test-key');
  assert.equal(sent.init.generationConfig.responseMimeType, 'application/json');
  assert.match(sent.init.contents[0].parts[0].text, /c1: Sunita/);
  delete process.env.LLM_API_KEY;
});

test('llm.js gives up after the time limit', async () => {
  process.env.LLM_API_KEY = 'test-key';
  const slow = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  await assert.rejects(parseWithLlm('x', {}, { fetchImpl: slow, timeoutMs: 50 }), /aborted/);
  delete process.env.LLM_API_KEY;
});

test('llm.js asks Groq first and reads JSON after Qwen thinking; Gemini, then OpenRouter, are the fallbacks', async () => {
  process.env.GEMINI_API_KEY = 'g-key';
  process.env.GROQ_API_KEY = 'q-key';
  process.env.OPENROUTER_API_KEY = 'o-key';
  const ctx = { customers: [{ id: 'c1', name: 'Sunita' }], items: [] };
  const answer = '{"intent":"payment","customerId":"c1","lines":[],"paid":"unknown","via":"cash","amountRupees":50}';
  const groqThinks = async (url, init) => {
    assert.match(url, /groq/);
    assert.equal(init.headers.authorization, 'Bearer q-key');
    return { ok: true, json: async () => ({ choices: [{ message: { content: `<think>{maybe}</think>\n${answer}` } }] }) };
  };
  const first = await parseWithLlm('Sunita ne pachas diye', ctx, { fetchImpl: groqThinks });
  assert.equal(first.provider, 'groq');
  assert.equal(first.amountRupees, 50);

  const calls = [];
  const onlyOpenRouter = async (url, init) => {
    calls.push(url);
    if (!url.includes('openrouter')) return { ok: false, status: 429, json: async () => ({}) };
    assert.equal(init.headers.authorization, 'Bearer o-key');
    return { ok: true, json: async () => ({ choices: [{ message: { content: `Here it is: ${answer}` } }] }) };
  };
  const last = await parseWithLlm('Sunita ne pachas diye', ctx, { fetchImpl: onlyOpenRouter });
  assert.equal(last.provider, 'openrouter');
  assert.equal(last.amountRupees, 50);
  assert.equal(calls.length, 3, 'groq, gemini, then openrouter');
  delete process.env.GEMINI_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
});

// BolKhata server. No npm packages: Node's built-in modules only, so
// `docker compose up` cannot fail on an install step.
//
// It does three things:
//   1. Serves the app from ./public (all shop data lives in the browser).
//   2. GET  /api/health  -> { ok, llm } so the app knows whether the optional LLM is on.
//   3. POST /api/parse   -> optional LLM fallback. With no key it answers
//      { ok: false, reason: "key_not_set" } and the app keeps working without it.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { parseWithLlm, llmConfigured } from './llm.js';

// Keys for the optional AI fallback, from .env next to this file (never sent to the browser).
// Real environment variables win over the file.
const ENV_FILE = new URL('./.env', import.meta.url);
if (existsSync(ENV_FILE)) {
  for (const line of readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const MAX_BODY_BYTES = 64 * 1024; // the shop's customer and item lists travel with each AI request

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'microphone=(self)',
};

function sendJson(res, status, body) {
  res.writeHead(status, {
    ...BASE_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body_too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function serveStatic(res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, BASE_HEADERS).end('Bad request');
    return;
  }
  if (rel.endsWith('/')) rel += 'index.html';

  const file = resolve(ROOT, '.' + rel);
  // Refuse anything that escapes ./public (for example /../server.js).
  if (file !== ROOT && !file.startsWith(ROOT + sep)) {
    res.writeHead(403, BASE_HEADERS).end('Forbidden');
    return;
  }

  try {
    const data = await readFile(file);
    res.writeHead(200, {
      ...BASE_HEADERS,
      'content-type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { ...BASE_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}

async function handleParse(req, res) {
  if (!llmConfigured()) {
    sendJson(res, 200, { ok: false, reason: 'key_not_set' });
    return;
  }
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    sendJson(res, 400, { ok: false, reason: 'bad_request' });
    return;
  }
  const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
  if (!text || text.length > 500) {
    sendJson(res, 400, { ok: false, reason: 'bad_text' });
    return;
  }
  try {
    const result = await parseWithLlm(text, payload.context || {});
    sendJson(res, 200, { ok: true, result });
  } catch (err) {
    console.error('[llm] parse failed:', err.message);
    sendJson(res, 200, { ok: false, reason: 'llm_failed' });
  }
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');

  if (pathname === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, llm: llmConfigured() });
    return;
  }
  if (pathname === '/api/parse') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, reason: 'method_not_allowed' });
      return;
    }
    await handleParse(req, res);
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, BASE_HEADERS).end('Method not allowed');
    return;
  }
  await serveStatic(res, pathname);
});

server.listen(PORT, HOST, () => {
  console.log(`BolKhata is running at http://localhost:${PORT}`);
  console.log(`LLM fallback: ${llmConfigured() ? 'on' : 'off (no LLM_API_KEY set)'}`);
});

// Docker sends SIGTERM on stop. Close cleanly instead of waiting to be killed.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The service worker saves a list of files for offline use. If one listed file is
// missing, the browser saves nothing at all, and nobody notices until the shop is
// offline. These checks keep the list and the public folder in step.

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const source = readFileSync(join(PUBLIC, 'sw.js'), 'utf8');
const listed = [...source.match(/const FILES = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const optMatch = source.match(/const OPTIONAL_FILES = \[([\s\S]*?)\];/);
const optional = optMatch ? [...optMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : [];

test('every file the service worker saves exists', () => {
  for (const path of listed) {
    if (path === './') continue; // the folder itself, served as index.html
    assert.ok(existsSync(join(PUBLIC, path)), `${path} is listed in sw.js but does not exist`);
  }
});

test('every app file is saved for offline use', () => {
  const files = readdirSync(PUBLIC, { recursive: true })
    .map((f) => String(f).replaceAll('\\', '/'))
    .filter((f) => /\.(html|css|js|svg|png|webmanifest)$/.test(f) && f !== 'sw.js');
  for (const f of files) assert.ok(listed.includes(`./${f}`) || optional.includes(`./${f}`), `public/${f} is missing from FILES in sw.js`);
});

test('the start page is saved under both its names', () => {
  assert.ok(listed.includes('./'));
  assert.ok(listed.includes('./index.html'));
});

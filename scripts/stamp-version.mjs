// Run when the app is published (GitHub Pages: deploy.yml; Vercel: vercel.json buildCommand).
// Writes, into public/ of the copy being published (never committed):
//   version.js   which version this is (the Today tab and Settings show it)
//   update.json  the same, for copies already on phones to see a new version is out
//   drive-config.js  only if GOOGLE_CLIENT_ID is set in the host's environment
//   lib/site-config.js  the site's own address on Vercel (for the Android app's AI and updates)
// Local copies keep the empty version.js, so they never offer an update.
import { writeFileSync } from 'node:fs';

const env = process.env;
const commit = (env.GITHUB_SHA || env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7);
if (!commit) {
  console.error('stamp-version: no GITHUB_SHA or VERCEL_GIT_COMMIT_SHA; nothing written');
  process.exit(0);
}
const built = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
writeFileSync('public/version.js', `export const VERSION = { commit: '${commit}', built: '${built}' };\n`);
const site = env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}/` : '';
if (site) writeFileSync('public/lib/site-config.js', `export const SITE = '${site}';\n`);
const bundle = env.BUNDLE_URL || '';
writeFileSync('public/update.json', `${JSON.stringify({ commit, built, ...(bundle ? { bundle } : {}) })}\n`);
if (/^[\w.-]+\.apps\.googleusercontent\.com$/.test(env.GOOGLE_CLIENT_ID || '')) {
  writeFileSync('public/lib/drive-config.js', `export const GOOGLE_CLIENT_ID = '${env.GOOGLE_CLIENT_ID}';\n`);
}
console.log('stamped', commit, built);

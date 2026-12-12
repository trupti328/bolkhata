// Copies the website (public/) into www, adds the Android-only files, and makes
// the app's own changes to that copy (android-changes.mjs).
// Run it after every change to the website, then build.
//
//   npm run sync     (this script, then "cap sync android")
//
// Where the website is: see site.mjs. It only reads the website; nothing there is changed.
import { cpSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { applyChanges } from './android-changes.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { websiteDir } from './site.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const site = websiteDir();
const www = join(here, 'www');

if (!existsSync(join(site, 'index.html'))) {
  console.error(`Website not found at ${site}`);
  process.exit(1);
}

rmSync(www, { recursive: true, force: true });
cpSync(site, www, { recursive: true });
cpSync(join(here, 'node_modules', '@capacitor', 'core', 'dist', 'capacitor.js'), join(www, 'capacitor.js'));
cpSync(join(here, 'native-web'), www, { recursive: true });

// Add native.css after styles.css, load capacitor.js and native.js before the
// app's own script, and the payments strip (pay/panel.js).
const page = join(www, 'index.html');
const html = readFileSync(page, 'utf8');
const tags = [
  '  <link rel="stylesheet" href="native.css">',
  '  <script src="capacitor.js"></script>',
  '  <script src="native.js"></script>',
  '  <script type="module" src="pay/panel.js"></script>',
  '</head>',
].join('\n');
if (!html.includes('</head>')) {
  console.error('index.html has no </head>; native.js was not added');
  process.exit(1);
}
writeFileSync(page, html.replace('</head>', tags));

// The app's own changes to its copy of the website (android-changes.mjs).
try {
  const done = await applyChanges(www, { readFile, writeFile });
  done.forEach((d) => console.log('changed', d));
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
console.log('www refreshed from', site);

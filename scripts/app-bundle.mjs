// Run on Vercel after stamp-version.mjs: builds the Android app's web files (the same
// copy `npm run sync` puts in the APK: the site plus android-app/native-web and
// capacitor.js) and zips them to public/app-bundle.zip. update.json then names it, so the
// Android app can download a new version in one tap (@capgo/capacitor-updater, self-hosted).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { deflateRawSync } from 'node:zlib';

if (!existsSync('android-app/node_modules/@capacitor/core')) {
  console.log('app-bundle: android-app packages not installed; no app bundle this time');
  process.exit(0);
}
execFileSync(process.execPath, ['refresh-web.mjs'], { cwd: 'android-app', stdio: 'inherit' });

const root = 'android-app/www';
const files = [];
const walk = (dir) => readdirSync(dir).forEach((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) walk(p);
  else if (!/\.zip$/.test(n)) files.push(p);
});
walk(root);

// A plain zip writer (deflate), so the build needs no packages.
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf) => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const parts = [];
const central = [];
let offset = 0;
for (const f of files) {
  const name = Buffer.from(relative(root, f).split('\\').join('/'));
  const data = readFileSync(f);
  const packed = deflateRawSync(data);
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
  head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(name.length, 26);
  const dir = Buffer.alloc(46);
  dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x0800, 8); dir.writeUInt16LE(8, 10);
  dir.writeUInt32LE(crc32(data), 16); dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(name.length, 28);
  dir.writeUInt32LE(offset, 42);
  parts.push(head, name, packed);
  central.push(dir, name);
  offset += head.length + name.length + packed.length;
}
const cd = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...parts, cd, end]);
writeFileSync('public/app-bundle.zip', zip);

// update.json names the bundle at this site's own address, with the zip's SHA-256: the
// updater plugin refuses a download without it ("Checksum required") and checks the file.
const info = JSON.parse(readFileSync('public/update.json', 'utf8'));
const site = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}/` : '';
if (site) {
  info.bundle = `${site}app-bundle.zip`;
  info.checksum = createHash('sha256').update(zip).digest('hex');
}
writeFileSync('public/update.json', `${JSON.stringify(info)}\n`);
console.log('app-bundle:', files.length, 'files,', Math.round(offset / 1024), 'KB', info.bundle || '(no site address)');

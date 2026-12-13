// Run on Vercel at build time: copy the newest Android app (built by GitHub Actions,
// android-apk.yml) into the site, so phones download it from this site's own address
// (/bolkhata.apk), never from GitHub. apk.json says which build it is (0 = none yet); the
// site only shows the download button, and the app only offers an update, when there is one.
import { writeFileSync } from 'node:fs';

const REPO = 'trupti328/bolkhata';
// installable: false while Play Protect blocks a browser install (payment alerts read notifications);
// the button and the in-app bar stay hidden, the file stays at /bolkhata.apk for cable installs.
const info = { build: 0, installable: false };
try {
  // The newest release's tag (apk-<build>), from GitHub's redirect: no API rate limit.
  const head = await fetch(`https://github.com/${REPO}/releases/latest`, { redirect: 'manual' });
  const tag = (head.headers.get('location') || '').split('/tag/')[1] || '';
  const build = Number(tag.replace('apk-', '')) || 0;
  if (build) {
    const res = await fetch(`https://github.com/${REPO}/releases/download/${tag}/bolkhata.apk`);
    if (!res.ok) throw new Error(`download ${res.status}`);
    const apk = Buffer.from(await res.arrayBuffer());
    if (apk.length < 1_000_000) throw new Error('too small to be the app');
    writeFileSync('public/bolkhata.apk', apk);
    Object.assign(info, { build, size: apk.length });
  }
  console.log('fetch-apk:', info.build ? `build ${info.build}, ${Math.round(info.size / 1024)} KB` : 'no APK released yet');
} catch (err) {
  console.log('fetch-apk: no APK this time:', err.message);
}
writeFileSync('public/apk.json', `${JSON.stringify(info)}\n`);

// The app's own web address (the Vercel site, with its AI and updates). The Android app,
// which runs from files on the phone, asks this address for /api/parse, /api/health,
// /api/log and update.json. Vercel's build also writes it (scripts/stamp-version.mjs).
export const SITE = 'https://bolkhata-blond.vercel.app/';

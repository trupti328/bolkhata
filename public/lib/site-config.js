// The app's own web address (the Vercel site, with its AI and updates). The Android app,
// which runs from files on the phone, asks this address for /api/parse, /api/health and
// update.json. Vercel's build fills it in (scripts/stamp-version.mjs); set it here for a
// build of the Android app made before the Vercel site exists. Empty = no server.
export const SITE = '';

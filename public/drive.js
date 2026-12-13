// Google Drive for the khata: sign in, then read and write one hidden file.
//
// The file lives in the app's own hidden Drive folder ("appDataFolder"): the owner's
// Drive, not ours, and BolKhata can see nothing else in it (scope drive.appdata).
// There is no BolKhata server in between: the browser talks to Google directly.
//
// Sign-in: on the website, Google's sign-in popup (Google Identity Services).
// In the Android app Google blocks that popup, so the app gives a token through
// window.BolKhataNative.getGoogleToken() (Trupti's native plugin).
import { GOOGLE_CLIENT_ID } from './lib/drive-config.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILE = 'bolkhata-khata.json';
const TOKEN_KEY = 'bolkhata.driveToken';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

const native = () => window.BolKhataNative?.getGoogleToken;
export const driveAvailable = () => Boolean(native() || GOOGLE_CLIENT_ID);
export const hasNativeSignIn = () => Boolean(native());

// The phone's sign-in costs nothing once the shopkeeper has said yes, and Google hands out a
// fresh token on each ask, so the app asks again every few minutes instead of holding one
// for most of an hour (a token that is nearly spent is what ends in a 401).
const NATIVE_TOKEN_SECONDS = 5 * 60;

// Does this failure need a person to tap "connect again"? Only when Google really wants one:
// the account or permission is missing, or a popup was closed. A hiccup (the phone's sign-in
// service busy, no network at that moment) is not one: the next sync just tries again.
export const needsPerson = (err) => /signed_out|sign_in_needed|popup|interaction|no_client_id|access_denied|consent|invalid_grant|unauthorized|insufficient|drive_403/.test(String(err?.message ?? err));

let token = null; // { value, expires }
try {
  const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
  if (saved && saved.expires > Date.now() + 60_000) token = saved;
} catch { /* no saved token */ }

function keep(value, seconds) {
  token = { value, expires: Date.now() + (Number(seconds) || 3600) * 1000 };
  try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify(token)); } catch { /* fine */ }
  return token.value;
}

let gis = null;
function loadGis() {
  if (gis) return gis;
  gis = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve(window.google);
    s.onerror = () => { gis = null; reject(new Error('gis_load_failed')); };
    document.head.appendChild(s);
  });
  return gis;
}

// interactive: true only from a button press (browsers block popups otherwise).
export async function getToken({ interactive = false } = {}) {
  if (token && token.expires > Date.now() + 60_000) return token.value;
  if (native()) {
    const t = await native()({ scope: SCOPE, interactive });
    if (!t?.accessToken) throw new Error('native_sign_in_failed');
    return keep(t.accessToken, Math.min(Number(t.expiresIn) || NATIVE_TOKEN_SECONDS, NATIVE_TOKEN_SECONDS));
  }
  if (!GOOGLE_CLIENT_ID) throw new Error('no_client_id');
  // Without a button press the sign-in may never answer (popup blocked): give up after 8 s.
  if (!interactive && !token) throw new Error('sign_in_needed');
  const google = await loadGis();
  return new Promise((resolve, reject) => {
    if (!interactive) setTimeout(() => reject(new Error('sign_in_needed')), 8000);
    const client = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPE,
      // '': Google asks for permission only the first time. After that, "connect again"
      // (each hour, when the token runs out) is one tap and the popup closes by itself.
      prompt: '',
      callback: (r) => (r.error ? reject(new Error(r.error)) : resolve(keep(r.access_token, r.expires_in))),
      error_callback: (e) => reject(new Error(e?.type || 'sign_in_failed')),
    });
    client.requestAccessToken();
  });
}

export function signOut() {
  token = null;
  try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* fine */ }
}

async function call(url, init = {}, retried = false) {
  const value = await getToken();
  const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), authorization: `Bearer ${value}` } });
  if (res.status === 401) {
    signOut();
    // In the app the phone can hand over a fresh token by itself: try once before asking a person.
    if (native() && !retried) return call(url, init, true);
    throw new Error('signed_out');
  }
  if (!res.ok) throw new Error(`drive_${res.status}`);
  return res;
}

async function findFile() {
  const q = encodeURIComponent(`name='${FILE}' and trashed=false`);
  const res = await call(`${API}?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)&orderBy=modifiedTime desc`);
  return (await res.json()).files?.[0] || null;
}

// -> { khata, fileId, modifiedTime } or { khata: null } when nothing is saved yet.
export async function readKhata() {
  const file = await findFile();
  if (!file) return { khata: null, fileId: null };
  const res = await call(`${API}/${file.id}?alt=media`);
  return { khata: JSON.parse(await res.text()), fileId: file.id, modifiedTime: file.modifiedTime };
}

export async function writeKhata(khata, fileId = null) {
  const body = JSON.stringify(khata);
  if (fileId) {
    await call(`${UPLOAD}/${fileId}?uploadType=media`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body });
    return fileId;
  }
  const boundary = `bk${Date.now()}`;
  const meta = JSON.stringify({ name: FILE, parents: ['appDataFolder'], mimeType: 'application/json' });
  const multipart = `--${boundary}\r\ncontent-type: application/json\r\n\r\n${meta}\r\n--${boundary}\r\ncontent-type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
  const res = await call(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body: multipart });
  return (await res.json()).id;
}

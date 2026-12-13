// New versions and phone notifications, for the website and for the Android app.
//
// Website: GitHub publishes update.json next to the app. When its commit differs from this
// copy's, the app offers the new version; one tap loads it.
// Android app: the same check, against the live site. With the updater plugin
// (@capgo/capacitor-updater, self-hosted, no Capgo account) one tap downloads the new
// files and restarts on them, keeping the khata. With the notification plugin
// (@capacitor/local-notifications) the phone shows notifications even when the app is shut.
// Without a plugin each part quietly does less; nothing breaks.

import { VERSION } from '../version.js';
import { SITE } from './site-config.js';

export { SITE };
const plugins = () => globalThis.Capacitor?.Plugins || {};
// Inside the Android app: Capacitor says so, or the page is the app's own (https://localhost),
// or the app's bridge is there, or Android's WebView marks its user agent with "wv".
export const isNative = () => Boolean(globalThis.Capacitor?.isNativePlatform?.()
  || (typeof location !== 'undefined' && location.hostname === 'localhost' && location.protocol === 'https:')
  || globalThis.BolKhataNative
  || (typeof navigator !== 'undefined' && /; wv\)/.test(navigator.userAgent)));
// The Android app (APK), from the repository's latest GitHub release.
export const APK_URL = `${SITE_BASE()}bolkhata.apk`;
function SITE_BASE() { try { return SITE || new URL('./', location.href).href; } catch { return SITE; } }

// Which Android app build this site has (apk.json, written at deploy; 0 = none yet).
export async function siteApkBuild() {
  try {
    const res = await fetch(`${SITE_BASE()}apk.json`, { cache: 'no-store' });
    // Only an APK a phone can install from the site counts. Today Play Protect blocks any app opened
    // from a browser that reads notifications (payment alerts need that), so APKs go in by cable
    // (android-app/BUILD.md) and apk.json says installable: false.
    if (!res.ok) return 0;
    const info = await res.json();
    return info.installable ? Number(info.build) || 0 : 0;
  } catch { return 0; }
}

// In the Android app: is there a newer APK than the one installed? Only needed when the app's
// Android part changed (new plugins, on-device speech); the screens update by themselves.
// The installed build is versionName "1.0.<n>"; GitHub Actions tags each release "apk-<n>".
export async function newerApk() {
  if (!isNative()) return null;
  try {
    const mine = Number(String((await plugins().CapacitorUpdater?.getBuiltinVersion?.())?.version || '').split('.')[2] || 0);
    const latest = await siteApkBuild();
    return mine && latest > mine ? latest : null;
  } catch { return null; }
}
// An Android phone's browser (not the app itself): offer the APK, which hears on the phone and reads UPI alerts.
export const androidBrowser = () => typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent) && !isNative();

// Tell the updater this version started fine. Without it, the updater puts the last good
// version back after a few seconds (its guard against a broken update).
export function startedOk() {
  plugins().CapacitorUpdater?.notifyAppReady?.().catch(() => {});
}

// The published version, if it is not the one running. A copy run from a computer has no
// version and is never told to update; the Android app built from one is (it is older
// than anything published from main).
export async function newerVersion(fetchImpl = fetch) {
  if (!VERSION.commit && !isNative()) return null;
  if (isNative() && !SITE) return null; // no web address to ask
  const res = await fetchImpl(isNative() ? `${SITE}update.json` : './update.json', { cache: 'no-store' });
  if (!res.ok) return null;
  const info = await res.json();
  return info?.commit && info.commit !== VERSION.commit ? info : null;
}

// Load the new version. Returns false when this Android app cannot (no updater plugin):
// it needs a new APK.
export async function applyUpdate(info) {
  if (!isNative()) {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    await reg?.update?.().catch(() => {});
    location.reload();
    return true;
  }
  const up = plugins().CapacitorUpdater;
  if (!up || !info?.bundle) return false;
  // The plugin will not download without the zip's SHA-256 (update.json carries it).
  const bundle = await up.download({ url: info.bundle, version: info.commit, checksum: info.checksum });
  await up.set(bundle); // restarts the app on the new files
  return true;
}

// ---------- notifications ----------
const NOTE_KEY = 'bolkhata.notify';
const local = () => plugins().LocalNotifications;
export const notesOn = () => { try { return localStorage.getItem(NOTE_KEY) === 'on'; } catch { return false; } };
// Reminders at a set time need the phone to wake the app: only the Android app can.
export const canRemind = () => isNative() && Boolean(local());
export const canNotify = () => canRemind() || ('Notification' in globalThis && 'serviceWorker' in navigator);

export async function setNotes(on) {
  let ok = false;
  if (on) {
    if (local()) ok = (await local().requestPermissions()).display === 'granted';
    else if ('Notification' in globalThis) ok = (await Notification.requestPermission()) === 'granted';
  }
  try { localStorage.setItem(NOTE_KEY, ok ? 'on' : 'off'); } catch { /* not kept */ }
  if (!ok && local()) await local().cancel({ notifications: [{ id: NOTE.evening }] }).catch(() => {});
  return ok;
}

export const NOTE = { update: 1, evening: 2, upi: 3, test: 4, reply: 5, alert: 6 };

// Show one now. A tag/id replaces the earlier one of the same kind instead of stacking.
export async function notify(id, title, body) {
  if (!notesOn()) return false;
  if (local()) {
    await local().schedule({ notifications: [{ id, title, body }] }).catch(() => {});
    return true;
  }
  const reg = await navigator.serviceWorker?.ready;
  if (!reg) return false;
  await reg.showNotification(title, { body, tag: String(id), icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' });
  return true;
}

// The evening check, at `hour` today (Android app only). Called after every change, so the
// text always carries the day's latest numbers; after that hour it waits for tomorrow's first change.
export async function remindTonight(title, body, { hour = 21, now = new Date() } = {}) {
  if (!notesOn() || !canRemind()) return false;
  const at = new Date(now);
  at.setHours(hour, 0, 0, 0);
  if (at <= now) return false;
  await local().schedule({ notifications: [{ id: NOTE.evening, title, body, schedule: { at, allowWhileIdle: true } }] }).catch(() => {});
  return true;
}

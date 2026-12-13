# Build the Android app (step by step)

For Trupti's laptop, which already builds the app. About 10 minutes. Every command runs in
PowerShell from the repo folder.

## 1. Get the latest code

```
cd <your bolkhata folder>
git checkout main
git pull
```

Check that `public/lib/site-config.js` has the Vercel address (Anish commits it after the
first Vercel deploy):

```
export const SITE = 'https://<project>.vercel.app/';
```

If it is still `''`, stop and ask Anish: without it the app cannot reach the AI, updates or logs.

## 2. Install the app's packages

This adds the two new plugins: updates (`@capgo/capacitor-updater`) and notifications
(`@capacitor/local-notifications`).

```
cd android-app
npm ci
```

## 3. Copy the website into the app

```
npm run sync
```

The output ends with `www refreshed from ...` and `Sync finished`. If it stops with a message
about `android-changes.mjs`, send Anish the message.

## 4. Build the APK

```
cd android
.\gradlew assembleDebug
```

The first build after adding plugins downloads a few things (2 to 5 minutes). It ends with
`BUILD SUCCESSFUL`. The APK is `android\app\build\outputs\apk\debug\app-debug.apk`.

## 5. Install it on the phone

Phone on USB, with USB debugging on:

```
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

`-r` keeps the khata already on the phone.

Install by cable only. The APK from the site (or sent over WhatsApp or Drive) shows "App blocked
to protect your device": in India, Play Protect blocks any app opened from a browser, chat app or
file manager if it asks to read notifications, and payment alerts need that to read UPI messages.
`adb install` is not checked this way. We keep one app with payment alerts rather than a second
build without them.

## 6. First open

1. Open BolKhata. Allow the microphone.
2. Settings → सूचनाएँ: turn on "फ़ोन पर सूचना दिखाएँ" and tap **Allow** on Android's question.
3. Settings → ऐप अपडेट: tap "नया वर्ज़न देखें". It says "यही सबसे नया है ✔" (or offers the update).
4. Say a hard sentence the app cannot read. It should ask the AI (Vercel) and show
   "AI से समझा, जाँच लीजिए".
5. Settings → सुनना: download Hindi and Marathi (हिंदी, मराठी). Android may also show its own
   download notice. Until a language is downloaded, voice for it will not start: no audio
   ever goes to Google's servers.

## 7. Test an update (no new APK)

1. Anish pushes any change to main, and Vercel deploys it (about 1 minute).
2. Close and reopen the app, or wait: it checks every 30 minutes.
3. A bar "नया वर्ज़न आया है" shows (and a notification if they are on). Tap it.
4. The app restarts on the new version; the khata is still there.
   Settings → ऐप अपडेट shows the new time.

If the new version fails to start, the plugin goes back to the last good one by itself.

## Only if something breaks

- `npm ci` fails: delete `android-app\node_modules` and run `npm ci` again.
- Gradle says SDK not found: set `ANDROID_HOME` to the Android SDK folder, or open the
  `android-app\android` folder once in Android Studio and let it sync.
- Notifications never show: Android Settings → Apps → BolKhata → Notifications → on.

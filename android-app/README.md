# BolKhata Android app

The website in `../public`, wrapped as an Android app with Capacitor. It adds what a WebView can't do on its own:

- **Voice in and out.** The WebView has no speech recognition or speech synthesis, so two Capacitor plugins do it. `native-web/native.js` gives `voice.js` stand-ins for both. The speech plugin is a local copy in `plugins/speech-recognition`, with language detection, shop names as hints, and a fix for every second listen failing.
- **UPI payment alerts.** A notification listener (`PaymentAlertService`) reads payment app notifications, and the strip under the header (`native-web/pay/`) ticks off sales and payments said with UPI. The shopkeeper turns on notification access in Android settings.
- **Google Drive sign-in.** Google blocks its website sign-in popup inside a WebView, so `GoogleDrivePlugin` signs in with the phone's own Google account and hands the token to `drive.js` (through `window.BolKhataNative.getGoogleToken` in `native.js`). After the first "Allow", new tokens come back without any screen.

## Google Drive setup

Google lets the app sign in only if its package name and signing key are registered as an **Android** OAuth client in the BolKhata Google Cloud project (the same project as the website's client ID). Each signing key needs its own Android client:

1. Get the key's SHA-1: `keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android` (for a debug build; every laptop has its own debug key).
2. In Google Cloud, Google Auth Platform → Clients → Create client → Android, package `com.bolkhata.app`, that SHA-1.

Without it, tapping the Drive button fails with a sign-in error. While the project is in Testing mode, only the Gmail accounts on its test-user list can sign in.

## Build

Needs Node 20+, JDK 21 and the Android SDK (`ANDROID_HOME` set).

```
cd android-app
npm ci
npm run sync
cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

`npm run sync` copies `../public` into `www` and runs `cap sync`. Run it after every website change, then build again. `adb install -r` keeps the khata already on the phone.

`npm test` runs the payment alert tests against the website's own code. `android-changes.mjs` is for edits only the app's copy needs; there are none at the moment.

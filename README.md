# BolKhata (बोलखाता)

A voice-first ledger for kirana shops (sales, udhaar, payments, stock) that also checks that UPI money really arrived. The shopkeeper speaks in Hindi, Marathi, English or a mix, the app reads back what it understood, and saves only after they say "haan". Soundbox lines, payment-app alerts and bank SMS are matched to each sale: ✔ received, ⏳ waiting, ✖ missing (moved to the customer's udhaar on "haan").

> "Ramesh ne do kilo cheeni aur ek tel ka packet liya, 300 diye, baaki udhaar likho."
>
> **BolKhata:** "रमेश गुप्ता या रमेश यादव?"  →  "Gupta"
>
> **BolKhata:** "रमेश गुप्ता: चीनी 2 किलो, तेल 1 पैकेट। कुल 340, 300 मिले, 40 उधार। सही है?"  →  "Haan"
>
> **BolKhata:** "लिख दिया। रमेश गुप्ता का 160 रुपये बाकी है।"

**Try it live: https://bolkhata-blond.vercel.app** (Chrome; allow the microphone). On a phone it opens the voice app; on a laptop it opens the full khata, and **🎤 बोलकर लिखें** at the top opens the voice app there too (or add `?app` to the address).

**Android app:** open the live link on an Android phone and tap the download icon in the header (`/bolkhata.apk`). It is built on every merge to main.

**How it fits together:**
- speech becomes text on the phone (Chrome's on-device recognition, or Android's in the app);
- a hands-free filter keeps khata talk and drops shop chatter (`public/lib/listen-filter.js`);
- our rule parser reads the sentence (`public/lib/parser.js`), the dialog asks for what is missing and reads it back (`public/lib/dialog.js`);
- an append-only ledger in paise keeps balances and stock (`public/lib/ledger.js`);
- payment truth matches soundbox, alert and SMS arrivals to sales (`public/lib/reconcile.js`, `payments.js`);
- an AI (Gemini, then Groq, then OpenRouter, keys on the server in `api/`) reads only the sentences the rules could not, and never does the maths;
- the khata syncs through the owner's own Google Drive.

To keep it on the phone like an app: on Android, tap **📲** in the header (or Chrome menu → *Install app*); on iPhone, open it in Safari and tap Share → *Add to Home Screen*. It then opens full screen with its own icon, and works offline once opened.

Updates arrive by themselves: the app checks the live link each time it opens. The Today tab shows which version is running, and if a newer one is published while the app is open, a green bar offers to load it.

Built for **India Runs on Voice 2026** (Scaler × Wispr Flow), Small business track.

## Why

Most kirana shops still keep udhaar in a notebook or in memory. Billing apps need typing in the middle of a sale, so shopkeepers give up on them. Entries get written late, written wrong, or not at all, and that udhaar is lost. A shopkeeper is already talking to customers all day; BolKhata lets them keep the khata the same way.

## Run it

You need Node 20 or newer (no packages to install), or Docker. No API key and no `.env` file are needed.

```bash
git clone https://github.com/trupti328/bolkhata.git
cd bolkhata
docker compose up --build
```

Open **http://localhost:3000 in Chrome** (or Edge) and allow the microphone.

- The mic only works on `localhost` or `https`. If you open the app from another device by IP address, use the typed box instead.
- Speech recognition uses the browser's built-in service, so it needs internet. Everything else works offline: after the first visit the app keeps a copy of itself on the phone (`public/sw.js`) and opens with no internet.
- The app starts with a sample shop (15 items, 8 customers, some earlier entries). "नमूना दुकान फिर से" on the home screen resets it, and "खाली खाता शुरू करें" starts an empty khata for a real shop (common items such as चीनी / साखर / sugar are still recognised by all their names when added).

The live link above is the same app, published by GitHub Actions after all tests pass. The microphone needs `https` or `localhost`, which is why the live link works on a phone and a laptop's Wi-Fi address does not.

Without Docker:

```bash
npm start
```

**Optional AI fallback.** Set `LLM_API_KEY` (a Google Gemini key; `LLM_MODEL` defaults to `gemini-2.5-flash`) and start with `npm start`. Only sentences the built-in parser cannot read are sent, with the shop's customer and item names. Gemini may only pick customers and items from those lists, by id, and say quantities and how the customer paid. The app checks every id, prices the entry with its own code, reads it back marked "AI से समझा, जाँच लीजिए", and saves only after "haan". Without a key, or offline, nothing changes. The live link (GitHub Pages) has no server, so it never uses the AI.

## Google Drive sync and the shop screen (optional)

The khata can sync to the shop owner's own Google Drive, into a hidden folder only BolKhata can see (scope `drive.appdata`). Then any phone or laptop signed in with the same Google account shows the same khata. Entries from several phones merge without loss, because the ledger only ever adds entries. `screen.html` is a read-only ledger for a laptop or TV at the counter: it reads Drive every 10 seconds, or this browser's khata when Drive is not set up.

The app maker sets this up once (shop owners only tap "Google Drive से जोड़ें"):
1. In Google Cloud, create a project and enable the **Google Drive API**.
2. **Google Auth Platform:** set the app name and support email; choose External, Testing; add test users; add the scope `https://www.googleapis.com/auth/drive.appdata`.
3. **Clients → Create client → Web application.** Add your addresses under Authorized JavaScript origins, for example `https://trupti328.github.io` and `http://localhost:3000`.
4. Paste the client ID into `public/lib/drive-config.js`. It is not a secret; the client secret is never needed.

Inside an Android app, Google blocks its web sign-in, so the app provides a token through `window.BolKhataNative.getGoogleToken()` from a native Google sign-in plugin.

## Try it

Tap the mic and speak, or tap one of the example sentences on the home screen, or type in the box.

Prefer tapping? The Customers tab has **＋ New customer** (add a phone number and the WhatsApp reminder opens their chat), and the Stock tab has **＋ Stock arrived** and **＋ New item**.

| Say | What happens |
|---|---|
| Ramesh ne do kilo cheeni aur ek tel ka packet liya, 300 diye, baaki udhaar likho | Asks which Ramesh, then reads back total 340, 300 paid, 40 udhaar |
| Pichla galat hai, teen kilo tha | Replaces the last entry: total 385, 85 udhaar. The old entry stays visible, marked removed |
| Sunilne teen litre doodh ghetla, paise nantar deil | Marathi sale on full udhaar, read back in Marathi |
| Sunita ko aadha kilo dal aur paav kilo chai patti, sab udhaar | 70 + 100 = 170 on Sunita's account |
| Suresh ne apna 500 rupaye ka udhaar chuka diya | Payment: Suresh 800 → 300 |
| Bees kilo cheeni aayi, 800 rupaye ki | Stock in: cheeni 40 → 60 kg |
| Sunita ka kitna baaki hai? | "सुनीता देशमुख का 350 रुपये बाकी है।" Nothing saved |
| Aaj kitna becha? / Aaj ka hisaab batao | Today's sales, cash and new udhaar |
| Cheeni kitni bachi hai? / How much sugar is left? | "स्टॉक में चीनी 40 किलो है।" and opens the Stock tab |
| Cheeni kitne mein kharidi thi? / साखरेची खरेदी किंमत? | "पिछली खरीद (Sharma Traders से): चीनी ₹39 किलो। बिक्री का दाम ₹45, यानी ₹6 किलो का मुनाफ़ा।" The Stock tab shows bought-at and margin for every item |
| Sharma Traders se bees kilo cheeni aayi / Received 20 kg sugar from Sharma | Stock with its supplier. The card also takes an expiry date; items expiring within 30 days turn red in the Stock tab (asked for by shopkeepers) |
| Kya expire hone wala hai? / Tel ki expiry kab hai? | "30 दिन में एक्सपायर: तेल …" / "तेल: एक्सपायरी … (20 दिन बाकी)" |
| Cheeni ka daam 48 karo / साखरेचा भाव 48 करा | "नया दाम: चीनी ₹48 किलो (अभी ₹45)। सही है?" Past sales keep their price |
| Cheeni 30 kilo bachi hai / साखर 30 किलो शिल्लक आहे | Shelf count: "ऐप में 40 किलो था, 10 किलो कम लिखूँगा।" Saved as an adjustment entry, never an edit. Or tap ✎ on any item in the Stock tab |
| Kaunsa maal khatam hone wala hai? / Kya mangwana hai? | Low stock and what to order |
| Kis kis ka udhaar baaki hai? / Who owes money? | All 6 customers who owe, biggest first, total 2,111 |
| Kiska sabse zyada udhaar baaki hai? | Suresh Jain, 800 |
| Imran ne ek kilo atta liya, udhaar | Offers to open an account for the new customer |
| Ek kilo | Asks "कौन सा सामान?" and saves nothing until answered |

The language follows you. In **ऑटो / Auto** (the default) the app starts in Hindi, notices which language you actually speak (Hindi, Marathi or English), and switches the screen, the replies and the listening to it. Pick **हिं / मरा / EN** to lock one language instead. Labels, replies, customer names and times all follow the language. Only the quoted line under each entry stays exactly as it was heard, because it is the record of what was said.

During a read-back you can say **haan / ho / theek hai / yes** to save, **nahi** to change something, a correction like **"nahi, teen kilo"**, a different name if it heard the wrong one (**"nahi, Mehta"**), or **cancel**.

## How it works

```
mic → browser speech recognition (hi-IN / mr-IN / en-IN)
    → parser: Devanagari to Latin letters, numbers, items, customers, what they want
    → conversation: ask one missing thing, or read back and wait for "haan"
    → ledger: price from the saved list, save, recalculate balances and stock
    → reply on screen and spoken with the phone's own voice
```

Rules the code follows:

- **No API key.** The sentence parser is plain JavaScript. Chrome's Hindi recognition returns Devanagari, which is turned into Latin letters (कितना → kitna) and matched on loose spellings, so cheeni, chini and चीनी are the same word.
- **Never guess.** Customer, item, quantity, unit and price are never guessed. Two customers called Ramesh means a question, not a pick. Numbers must match exactly, so "saath" (60) and "saat" (7) are never confused.
- **All maths in code.** Money is stored in paise and quantities in thousandths of a unit, so nothing drifts.
- **Nothing is edited or deleted.** A correction adds a reversal and a new entry. Balances and stock are always recalculated from the entries.
- **Save only after yes.** A new customer is created only when the shopkeeper confirms. "Hmm" is not a yes.

## Project layout

```
server.js              small Node server, no npm packages
public/
  index.html, styles.css, app.js   screens
  voice.js                         speech in and out (browser APIs)
  sw.js                            offline copy of the app (internet first, saved copy if offline or slow)
  manifest.webmanifest, icons/    makes it installable on the home screen (Android and iPhone)
  lib/text.js                      Devanagari to Latin, spelling keys
  lib/parser.js                    understanding one sentence
  lib/dialog.js                    questions, read-back, corrections
  lib/ledger.js                    entries, balances, stock
  lib/seed.js                      sample shop
  lib/storage.js                   reading the saved khata safely (never overwrites one it cannot read)
  lib/replies.js, ui-text.js       Hindi, Marathi and English text
test/                  ledger, parser and conversation tests
```

## Tests

```bash
node --test
```

More than 1,000 tests cover the ledger maths, the parser (each test sentence in Latin and in Devanagari, plus spoken Marathi forms such as पाचशे and विकलं), whole conversations (two Rameshes, corrections, cancelling), payment checking (bank SMS, payment alerts, soundbox lines, matching), the AI fallback's checks, and `test/offscript.test.js`: sentences mentors tried off-script that once saved wrong money.

## Privacy

Shop data (customers, balances, entries) stays on the device and, if the owner turns it on, in their own Google Drive; there is no server database. No audio is stored or sent: speech becomes text on the phone. When online, the written sentence of a new entry may be checked by the AI; Settings → सुनना → "कुछ भी फ़ोन से बाहर न जाए" turns that off too. WhatsApp reminders open WhatsApp with a message ready to send, and the shopkeeper chooses whether to send it.

## Known limits

- On-device listening needs Chrome 139 or newer (or the Android app) and a one-time language-pack download; Hindi and English packs exist, Marathi is heard with the Hindi pack. Other browsers can listen online after the owner allows it.
- Many phones have no Marathi voice, so Marathi replies are read with a Hindi voice.
- Items must be in the list (add new ones in the सामान tab). Unknown items are named and never guessed.
- The sample bank SMS and payment-alert wordings in the tests are written by us; real ones are being added.

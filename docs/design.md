# BolKhata design (12 Dec 2026, v2)

This look is calm paper and ink. It came from a research agent, a design agent and two Neon reviews, after the owner rejected v1 (a maroon "bahi" cover with heavy, big type) as too bold, too big and in bad colours.

- **Colours:** page `#f8f7f4`, cards `#ffffff`, text `#18181b`, muted `#64748b`, lines `#e7e5e0`.
- **Brand maroon** `#7f1d1d` is used only for the thin top strip, the logo, the mic and the current tab.
- **Money colours appear only where money is:**
  - came in `#15803d`
  - still owed `#dc2626`
  - UPI not seen yet `#b45309`
- **Type:** Noto Sans plus Noto Sans Devanagari. The heaviest weight is 600; never use 700 or more.

## Phone app (`index.html`): quick voice tool at the counter

- **Header:** logo, sound on/off, and a gear for Settings. The gear shows an amber dot when backup is off.
- **Home:** a small "today" card (sales, UPI ✔ received, UPI ⏳ pending), then the last 5 entries straight away, then example sentences as one scrolling strip (only until the first sentence, or after a miss).
- **Settings:** in this order:
  1. Google Drive backup, with plain wording
  2. the laptop screen address
  3. language
  4. speak replies
  5. install
  6. sample or empty khata
  7. version
- **Confirm card:** the body scrolls and the buttons always stay visible. The conversation clears itself 6 s after it is done.

## Laptop (`screen.html`): the full khata, read-only

There is a side menu with four sections:

- **Today:** four figures; two columns, "came in" and "still out", with UPI not yet seen at the top; a footer with the biggest udhaar and low stock.
- **Full khata:** every entry ever, filtered by period (today, yesterday, 7 days, 30 days, all), kind and search. Entries are grouped by day with that day's sales, and the sums are for what is shown.
- **Customers:** all customers with balance, last entry and count. Click one to see their whole history.
- **Stock:** level, prices, margin, reorder level and expiry.

## Motion (short, only when something happened)

- **Phone:** the card rises (220 ms); a saved line slides in with a soft wash of its money colour; sums roll (350 ms); sections crossfade (120 ms); the tab marker slides. The mic shows one ring while listening, a turning arc while thinking, and a still ring while speaking.
- **Laptop:** when UPI money is seen, its line glides from "still out" to "came in" (a view transition, 340 ms) and the sums roll. A pending UPI tag breathes gently.
- Reduce-motion turns every animation off.

The shared code is in `public/lib/motion.js`.

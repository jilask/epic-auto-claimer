# Epic Games Freebie Auto-Claimer

Minimal Manifest V3 Chrome/Brave/Edge extension (zero third-party dependencies) that checks for active free games on the Epic Games Store and claims them using your existing logged-in browser session.

## Prerequisites

- A Chromium-based browser (**Google Chrome**, **Brave**, **Microsoft Edge**, Vivaldi, Opera, etc.).
- An Epic Games account that you are **signed into** in that browser.
- **English UI on the Epic Games Store (`en-US`):** The extension queries `locale=en-US` and matches English button/status labels (`Get`, `Continue`, `Place Order`, `Add to library`, `In Library`, `Owned`, `Thank you`, `Order complete`, `Added to library`).

## 1. Get the Extension Files

Choose either option:

- **Git clone:**
  ```bash
  git clone https://github.com/jilask/epic-auto-claimer.git
  ```
- **Download ZIP:** Open the repository on GitHub, click **Code → Download ZIP**, and extract the archive.

> **Important:** Keep the extracted `epic-auto-claimer` folder in a permanent location (for example, `~/epic-auto-claimer` or `Documents/epic-auto-claimer`). Because it is loaded as an unpacked extension, moving or deleting the folder will break it in your browser.

## 2. Install the Extension (Load Unpacked)

1. Open your browser's extensions page:
   - **Chrome:** `chrome://extensions`
   - **Brave:** `brave://extensions`
   - **Edge:** `edge://extensions`
   - *(Other Chromium browsers usually use `<browser>://extensions` or **Menu → Extensions → Manage Extensions**.)*
2. Toggle **Developer mode** **ON** (top-right corner in Chrome/Brave, left sidebar in Edge).
3. Click **Load unpacked**.
4. Select the `epic-auto-claimer` folder — specifically the folder that directly contains `manifest.json`.
5. Confirm **Epic Games Freebie Auto-Claimer** appears in your extensions list and is enabled.

## 3. Initial Setup & First Run

1. **Sign in to Epic Games Store:** Visit [store.epicgames.com](https://store.epicgames.com/) and log in. Keep your session signed in (do not sign out or clear cookies for `store.epicgames.com`).
   - *Tip:* Make sure the store language is set to English if you previously switched regions/languages.
2. **Pin the toolbar icon (recommended):** Click the puzzle-piece (**Extensions**) icon in the browser toolbar and pin **Epic Games Freebie Auto-Claimer** so you can trigger a check with one click.
3. **Run your first manual check:** On initial install, the extension schedules its background alarm without immediately opening tabs. Click the pinned extension icon to run the first check right away.
4. **Watch the first claim (optional):** Each unclaimed free game opens in a background tab (`?autoClaimId=...`), spaced **45 seconds** apart. Switch to that tab if you want to watch it click **Get → Place Order / Add to library**, or if Epic prompts you for a login/CAPTCHA.
5. **Leave it running:** After setup, no further action is needed. Keep your browser open periodically (or just use it normally) and the extension will check automatically.

> **Updating later:** If you pull or download a newer version, replace the files in the same folder, go back to `chrome://extensions` (or `brave://extensions`), and click the **Reload** (↻) button on the extension card.

## How It Works

- **Triggers:**
  - Automatically on **browser startup**
  - Automatically every **360 minutes (6 hours)** via `chrome.alarms` (`epic-free-games-check`)
  - Manually whenever you **click the extension toolbar icon**
- **Discovery:** Fetches active promotions from:
  `https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US`
- **Filtering:** Keeps only items with `discountPrice === 0` and an active `discountPercentage === 0` offer window, then skips any ID already saved in `chrome.storage.local.claimedIds`.
- **Claiming:** Opens unclaimed games one at a time in a background tab with a **45-second delay** between games, clicks **Continue** on age gates if shown, clicks **Get**, watches the checkout frame (`/purchase`, `/*/purchase`, `/checkout`, `/*/checkout`) or inline `#webPurchaseContainer` within a **2-minute active claim window**, verifies the price is explicitly zero/free, clicks **Place Order** or **Add to library**, records the ID in `claimedIds`, and closes the tab on confirmation (`Thank you`, `Thanks for your order`, `Order complete`, `Added to (your) library`, `Now in your library`, `You now own`, or `In Library` / `Owned` after submit).
- **Already owned:** If a game page shows **In Library** or **Owned**, it records the game ID and closes the tab automatically.

## Security & Safety

- **Zero dependencies:** Pure JavaScript, Manifest V3.
- **Minimal permissions:** Only `alarms`, `storage`, and `tabs`.
- **Strict host scope:** Only `https://store-site-backend-static.ak.epicgames.com/*` and `https://store.epicgames.com/*`.
- **Zero-price guard:**
  - Never clicks **Place Order** or **Add to library** unless checkout confirms the price is `0` / `Free` (`0.00`, `Free`, `$0`, `US$0.00`, `CA$0.00`, `€0`, `£0`, `¥0`, `₹0`, `INR 0.00`, `R$0,00`, etc.) with no non-zero amount in the total row.
  - On Epic's streamlined free-game `/checkout` screen (which omits a `Total` / `You Pay` row), it hard-blocks if **any** non-zero price appears anywhere in the checkout scope and only clicks **Add to library** when a free/zero indicator (`This is free` + zero/free token, or a standalone visible zero/free price element) is present.
  - Immediately aborts on any non-zero amount; retries on transient loading states while the checkout UI finishes rendering.
- **Non-intrusive:** `content.js` exits immediately unless the tab has an `autoClaimId` query parameter or is a `/purchase` or `/checkout` frame opened within the active 2-minute claim window.
- **Manual CAPTCHA/login handling:** Stops immediately and leaves the tab open if hCaptcha, reCAPTCHA, Arkose, or a login prompt appears.

## Configuration (Optional)

There is no settings UI — all behavior is controlled by constants at the top of `background.js` and `content.js`. If you edit a value, reload the extension on the extensions page.

| File | Constant | Default | Purpose |
| --- | --- | --- | --- |
| `background.js` | `CHECK_INTERVAL_MINUTES` | `360` | How often to auto-check (6 hours) |
| `background.js` | `NEXT_GAME_DELAY_MINUTES` | `0.75` | Delay between queued games (45 seconds) |
| `background.js` | `ACTIVE_CLAIM_WINDOW_MS` | `120000` | How long `/purchase` and `/checkout` frames stay eligible for auto-claim (2 min) |
| `content.js` | `POLL_INTERVAL_MS` | `1500` | Delay between DOM checks while claiming (1.5s) |
| `content.js` | `STORE_MAX_TRIES` | `25` | Max polls on a store page (~37.5s) |
| `content.js` | `PURCHASE_MAX_TRIES` | `30` | Max polls on the checkout frame (~45s) |

## Inspecting Logs & Testing

1. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
2. Find **Epic Games Freebie Auto-Claimer** and click **service worker** (under *Inspect views*) to open its DevTools console.
3. **Check logs / run manually:** Click the toolbar icon, or run `checkAndClaim()` in the Service Worker console. Logs are prefixed with `[Epic Auto-Claimer]`.
4. **Test full checkout flow:** In the Service Worker console, replace `<free-game-slug>` with a currently free game's URL slug and run:
   ```js
   await chrome.storage.local.set({ activeClaimUntil: Date.now() + 120000, activeClaimGameId: "test-123" });
   await chrome.tabs.create({ url: "https://store.epicgames.com/en-US/p/<free-game-slug>?autoClaimId=test-123", active: true });
   ```
   Verify it clicks **Get**, loads `/purchase` or `/checkout`, confirms the zero/free price, clicks **Place Order** or **Add to library**, and closes on confirmation.
5. **Clear the test ID (or inspect saved claims):**
   ```js
   const { claimedIds = [] } = await chrome.storage.local.get("claimedIds");
   console.log(claimedIds);
   await chrome.storage.local.set({ claimedIds: claimedIds.filter((id) => id !== "test-123") });
   ```

## Troubleshooting

- **Nothing happened right after installing:** That's expected — `onInstalled` schedules the 6-hour alarm but doesn't trigger an immediate check. Click the extension toolbar icon once (or restart the browser) to run it now.
- **Tab stayed open without claiming:** Check the tab for a **login prompt**, **hCaptcha / security check**, or **age gate**. The extension intentionally pauses and leaves the tab open for manual intervention whenever login or CAPTCHA is detected.
- **Extension didn't click `Get`, `Place Order`, or `Add to library`:** Make sure your Epic Games Store language is set to English (`en-US`), since the extension matches English button labels. Open the tab's DevTools console (`F12`) and check for `[Epic Auto-Claimer]` warnings (including any safety-guard message).
- **A game wasn't retried after you closed its tab early:** Once a game is detected as owned or confirmed, its ID is added to `chrome.storage.local.claimedIds`. If you want to clear all saved IDs and re-check, run `await chrome.storage.local.remove("claimedIds")` in the Service Worker console.
- **Extension broke or shows an error on the extensions page:** Verify the `epic-auto-claimer` folder wasn't moved, renamed, or deleted.
- **Browser warns about Developer mode extensions:** Chromium browsers may occasionally show a reminder banner for unpacked extensions; this is normal and does not affect functionality.

## Icons

Vector sources live in `icons/icon.svg` (`128×128`) and `icons/icon-toolbar.svg` (pixel-aligned `16×16` toolbar mark), with pre-rendered PNGs at `16`, `24`, `32`, `48`, and `128px`.

## License & Disclaimer

Released under the [MIT License](LICENSE).

This project is an independent open-source utility and is not affiliated with, endorsed by, or sponsored by Epic Games, Inc. Use at your own discretion; automated interaction with the store may conflict with Epic Games' Terms of Service.

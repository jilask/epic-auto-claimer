# Epic Games Freebie Auto-Claimer

Minimal Manifest V3 Chrome/Brave/Edge extension (zero third-party dependencies) that checks for active free games on the Epic Games Store and claims them using your existing logged-in browser session.

## Prerequisites

- A Chromium-based browser (**Google Chrome**, **Brave**, **Microsoft Edge**, Vivaldi, Opera, etc.).
- An Epic Games account that you are **signed into** in that browser.
- **English UI on the Epic Games Store (`en-US`):** The extension queries `locale=en-US` and matches English button/status labels (`Get`, `Continue`, `Place Order`, `In Library`, `Owned`, `Thank you`, `Order complete`).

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
4. **Watch the first claim (optional):** Each unclaimed free game opens in a background tab (`?autoClaimId=...`), spaced **45 seconds** apart. Switch to that tab if you want to watch it click **Get → Place Order**, or if Epic prompts you for a login/CAPTCHA.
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
- **Claiming:** Opens unclaimed games one at a time in a background tab with a **45-second delay** between games, clicks **Continue** on age gates if shown, clicks **Get**, waits for the `/purchase` checkout frame inside a **2-minute active claim window**, verifies the total is explicitly zero/free, clicks **Place Order**, records the ID in `claimedIds`, and closes the tab.
- **Already owned:** If a game page shows **In Library** or **Owned**, it records the game ID and closes the tab automatically.

## Security & Safety

- **Zero dependencies:** Pure JavaScript, Manifest V3.
- **Minimal permissions:** Only `alarms`, `storage`, and `tabs`.
- **Strict host scope:** Only `https://store-site-backend-static.ak.epicgames.com/*` and `https://store.epicgames.com/*`.
- **Zero-price guard:** Never clicks **Place Order** unless the checkout page/iframe explicitly confirms the total is `0` / `Free` (`0.00`, `Free`, `$0`, `€0`, `£0`, `¥0`, `₹0`, etc.) and contains no non-zero total amount.
- **Non-intrusive:** `content.js` exits immediately unless the tab has an `autoClaimId` query parameter or is a `/purchase` frame opened within the active 2-minute claim window.
- **Manual CAPTCHA/login handling:** Stops immediately and leaves the tab open if hCaptcha, reCAPTCHA, Arkose, or a login prompt appears.

## Configuration (Optional)

There is no settings UI — all behavior is controlled by constants at the top of `background.js` and `content.js`. If you edit a value, reload the extension on the extensions page.

| File | Constant | Default | Purpose |
| --- | --- | --- | --- |
| `background.js` | `CHECK_INTERVAL_MINUTES` | `360` | How often to auto-check (6 hours) |
| `background.js` | `NEXT_GAME_DELAY_MINUTES` | `0.75` | Delay between queued games (45 seconds) |
| `background.js` | `ACTIVE_CLAIM_WINDOW_MS` | `120000` | How long `/purchase` frames stay eligible for auto-claim (2 min) |
| `content.js` | `POLL_INTERVAL_MS` | `1500` | Delay between DOM checks while claiming (1.5s) |
| `content.js` | `STORE_MAX_TRIES` | `20` | Max polls on a store page (~30s) |
| `content.js` | `PURCHASE_MAX_TRIES` | `25` | Max polls on the checkout frame (~37.5s) |

## Inspecting Logs & Testing

1. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
2. Find **Epic Games Freebie Auto-Claimer** and click **service worker** (under *Inspect views*) to open its DevTools console.
3. **Check logs / run manually:** Click the toolbar icon, or run `checkAndClaim()` in the Service Worker console. Logs are prefixed with `[Epic Auto-Claimer]`.
4. **Test full checkout flow:** In the Service Worker console, replace `<free-game-slug>` with a currently free game's URL slug and run:
   ```js
   await chrome.storage.local.set({ activeClaimUntil: Date.now() + 120000, activeClaimGameId: "test-123" });
   await chrome.tabs.create({ url: "https://store.epicgames.com/en-US/p/<free-game-slug>?autoClaimId=test-123", active: true });
   ```
   Verify it clicks **Get**, loads `/purchase`, confirms the zero/free total, clicks **Place Order**, and closes on confirmation.
5. **Clear the test ID (or inspect saved claims):**
   ```js
   const { claimedIds = [] } = await chrome.storage.local.get("claimedIds");
   console.log(claimedIds);
   await chrome.storage.local.set({ claimedIds: claimedIds.filter((id) => id !== "test-123") });
   ```

## Troubleshooting

- **Nothing happened right after installing:** That's expected — `onInstalled` schedules the 6-hour alarm but doesn't trigger an immediate check. Click the extension toolbar icon once (or restart the browser) to run it now.
- **Tab stayed open without claiming:** Check the tab for a **login prompt**, **hCaptcha / security check**, or **age gate**. The extension intentionally pauses and leaves the tab open for manual intervention whenever login or CAPTCHA is detected.
- **Extension didn't click `Get` or `Place Order`:** Make sure your Epic Games Store language is set to English (`en-US`), since the extension matches English button labels. Open the tab's DevTools console (`F12`) and check for `[Epic Auto-Claimer]` warnings (including any safety-guard message).
- **A game wasn't retried after you closed its tab early:** Once a game is detected as owned or confirmed, its ID is added to `chrome.storage.local.claimedIds`. If you want to clear all saved IDs and re-check, run `await chrome.storage.local.remove("claimedIds")` in the Service Worker console.
- **Extension broke or shows an error on the extensions page:** Verify the `epic-auto-claimer` folder wasn't moved, renamed, or deleted.
- **Browser warns about Developer mode extensions:** Chromium browsers may occasionally show a reminder banner for unpacked extensions; this is normal and does not affect functionality.

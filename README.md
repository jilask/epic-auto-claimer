# Epic Games Freebie Auto-Claimer

Minimal Manifest V3 Chrome/Brave extension (zero third-party dependencies) that checks for active free games on the Epic Games Store and claims them using your existing logged-in browser session.

## Security & Safety

- **Zero dependencies:** Pure JavaScript, Manifest V3.
- **Minimal permissions:** `alarms`, `storage`, `tabs`.
- **Strict host scope:** Only `https://store-site-backend-static.ak.epicgames.com/*` and `https://store.epicgames.com/*`.
- **Zero-price guard:** Never clicks **Place Order** unless the checkout page/iframe explicitly confirms the total is `0` / `Free` (`0.00`, `Free`, `₹0`, `¥0`, `$0`, `€0`, etc.) and contains no non-zero total amount.
- **Non-intrusive:** `content.js` exits immediately unless the tab has an `autoClaimId` query parameter or is a `/purchase` frame opened within the active 2-minute claim window.
- **Manual CAPTCHA/login handling:** Stops immediately and leaves the tab open if hCaptcha or a login prompt appears.

## Load Unpacked (Chrome / Brave)

1. Make sure you are signed into [store.epicgames.com](https://store.epicgames.com/) in your browser.
2. Open `chrome://extensions` (or `brave://extensions`).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select this `epic-auto-claimer/` folder.
5. (Optional) Pin the extension icon so you can click it to trigger a manual check anytime.

## How It Works

- Automatically runs on browser startup and every **360 minutes (6 hours)** via `chrome.alarms`, or whenever you click the extension toolbar icon.
- Fetches active promotions from `freeGamesPromotions?locale=en-US`, filters for `discountPrice === 0` with an active `discountPercentage === 0` offer window, skips IDs recorded in `chrome.storage.local.claimedIds`, and opens each unclaimed game in a background tab with a 45-second delay between games.
- Closes the tab automatically once `"In Library"` / `"Owned"` or `"Thank you"` / `"Order complete"` is detected.

## Testing

1. Open the extension's **Service Worker** DevTools console from `chrome://extensions` (or `brave://extensions`).
2. **Test A (API & already-owned flow):** Click the extension icon (or run `checkAndClaim()` in the Service Worker console). Confirm it fetches active free games, skips already-claimed IDs, opens an unclaimed game tab, detects `"In Library"`/`"Owned"`, stores the ID in `chrome.storage.local.claimedIds`, and closes the tab.
3. **Test B (full checkout flow):** In the Service Worker console, run:
   ```js
   await chrome.storage.local.set({ activeClaimUntil: Date.now() + 120000, activeClaimGameId: "test-123" });
   await chrome.tabs.create({ url: "https://store.epicgames.com/en-US/p/<free-game-slug>?autoClaimId=test-123", active: true });
   ```
   Verify it clicks **Get**, loads `/purchase`, confirms the zero/free total, clicks **Place Order**, and closes on confirmation.
4. Clear the test ID after verifying:
   ```js
   const { claimedIds = [] } = await chrome.storage.local.get("claimedIds");
   await chrome.storage.local.set({ claimedIds: claimedIds.filter((id) => id !== "test-123") });
   ```

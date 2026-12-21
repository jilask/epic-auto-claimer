(() => {
  if (window.__epicAutoClaimerStarted) {
    return;
  }

  const POLL_INTERVAL_MS = 1500;
  const STORE_MAX_TRIES = 20;
  const PURCHASE_MAX_TRIES = 25;
  const ACTIVE_CLAIM_WINDOW_MS = 2 * 60 * 1000;

  const ZERO_PRICE_TOKEN_RE =
    /(?:^|[\s:(\[])(?:free|[$€£¥₹]\s*0(?:[.,]0{1,2})?|0(?:[.,]0{1,2})?\s*(?:[$€£¥₹]|usd|eur|gbp|inr|jpy))(?:$|[\s.,)\]])/i;
  const NON_ZERO_PRICE_RE =
    /(?:[$€£¥₹]\s*(?:0*[1-9]\d*(?:[.,]\d{1,2})?|0+[.,](?:0[1-9]|[1-9]\d?))|(?:0*[1-9]\d*(?:[.,]\d{1,2})?|0+[.,](?:0[1-9]|[1-9]\d?))\s*(?:[$€£¥₹]|usd|eur|gbp|inr|jpy))/i;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function normalizeText(value) {
    return (value || "").replace(/\s+/g, " ").trim();
  }

  function isVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      Number(style.opacity) === 0
    ) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isEnabledButton(el) {
    if (!isVisible(el)) return false;
    if (el.disabled) return false;
    if (el.getAttribute("aria-disabled") === "true") return false;
    return true;
  }

  function findClickableByExactText(targetText) {
    const lowerTarget = targetText.toLowerCase();
    const candidates = document.querySelectorAll(
      'button, [role="button"], a[role="button"], [data-testid*="purchase"], [data-testid*="cta"]'
    );
    for (const el of candidates) {
      if (!isVisible(el)) continue;
      if (normalizeText(el.textContent).toLowerCase() === lowerTarget) {
        return el;
      }
    }
    return null;
  }

  function hasExactVisibleLabel(targetTexts) {
    const targets = new Set(targetTexts.map((t) => t.toLowerCase()));
    const candidates = document.querySelectorAll(
      'button, [role="button"], span, div, h1, h2, h3'
    );
    for (const el of candidates) {
      if (el.children.length > 1 || !isVisible(el)) continue;
      const text = normalizeText(el.textContent).toLowerCase();
      if (targets.has(text)) {
        return text;
      }
    }
    return null;
  }

  function detectCaptchaOrLogin() {
    const captchaEl = document.querySelector(
      'iframe[src*="hcaptcha"], iframe[title*="hCaptcha" i], .h-captcha, [data-hcaptcha-widget-id], iframe[src*="arkoselabs"], iframe[src*="recaptcha"]'
    );
    if (captchaEl && isVisible(captchaEl)) {
      return "CAPTCHA challenge detected";
    }

    if (/\/login\b|\/id\/login/i.test(location.pathname)) {
      return "Login page detected";
    }

    const bodyText = normalizeText(document.body?.innerText || "");
    if (
      /verify you are human|complete the security check|please complete the captcha/i.test(
        bodyText
      )
    ) {
      return "CAPTCHA prompt detected";
    }

    if (
      /sign in to your epic games account|enter your email address to sign in/i.test(
        bodyText
      )
    ) {
      return "Login prompt detected";
    }

    return null;
  }

  function isZeroOrFreeTotalConfirmed() {
    // 1. Prefer explicit total rows inside order summary / purchase containers.
    const summarySelectors = [
      '[class*="order-summary" i]',
      '[class*="payment-summary" i]',
      '[class*="price-summary" i]',
      '[data-testid*="summary" i]',
      '[data-testid*="total" i]',
    ];
    const containers = document.querySelectorAll(summarySelectors.join(", "));
    const candidateTexts = [];

    for (const container of containers) {
      if (!isVisible(container)) continue;
      const lines = (container.innerText || "")
        .split("\n")
        .map(normalizeText)
        .filter(Boolean);
      for (let i = 0; i < lines.length; i += 1) {
        if (/\b(total|you pay|order total)\b/i.test(lines[i])) {
          const combined = [lines[i], lines[i + 1] || ""].join(" ");
          candidateTexts.push(combined);
        }
      }
    }

    // 2. Fallback: scan visible elements whose text directly mentions "Total" / "You Pay".
    if (candidateTexts.length === 0) {
      const blocks = document.querySelectorAll("div, p, li, tr, dl, section");
      for (const el of blocks) {
        if (!isVisible(el)) continue;
        const text = normalizeText(el.innerText || "");
        if (
          text.length > 0 &&
          text.length <= 80 &&
          /\b(total|you pay|order total)\b/i.test(text) &&
          !/subtotal/i.test(text)
        ) {
          candidateTexts.push(text);
        }
      }
    }

    if (candidateTexts.length === 0) {
      return { ok: false, reason: "No explicit Total / You Pay row found." };
    }

    // Check from the most specific / final matching total row.
    for (let i = candidateTexts.length - 1; i >= 0; i -= 1) {
      const text = candidateTexts[i];
      if (NON_ZERO_PRICE_RE.test(text)) {
        return {
          ok: false,
          reason: `Non-zero amount detected in total row: "${text}"`,
        };
      }
      if (ZERO_PRICE_TOKEN_RE.test(text)) {
        return { ok: true, matched: text };
      }
    }

    return {
      ok: false,
      reason: `Total row did not confirm zero/free: ${candidateTexts.join(" | ")}`,
    };
  }

  async function sendGameDone(gameId) {
    if (!gameId) {
      const { activeClaimGameId } = await chrome.storage.local.get(
        "activeClaimGameId"
      );
      gameId = activeClaimGameId || "";
    }
    console.log(`[Epic Auto-Claimer] Sending GAME_DONE for "${gameId}".`);
    try {
      await chrome.runtime.sendMessage({ type: "GAME_DONE", gameId });
    } catch (err) {
      console.warn("[Epic Auto-Claimer] Failed to send GAME_DONE:", err);
    }
  }

  async function runStorePageFlow(autoClaimId) {
    console.log(`[Epic Auto-Claimer] Store page flow started for ${autoClaimId}`);
    await chrome.storage.local.set({
      activeClaimGameId: autoClaimId,
      activeClaimUntil: Date.now() + ACTIVE_CLAIM_WINDOW_MS,
    });

    let getClicked = false;
    let ageGateClicked = false;

    for (let attempt = 1; attempt <= STORE_MAX_TRIES; attempt += 1) {
      const blocker = detectCaptchaOrLogin();
      if (blocker) {
        console.warn(
          `[Epic Auto-Claimer] Stopping on store page: ${blocker}. Leaving tab open for manual intervention.`
        );
        return;
      }

      if (!ageGateClicked) {
        const continueBtn = findClickableByExactText("Continue");
        if (continueBtn && isEnabledButton(continueBtn)) {
          console.log(
            `[Epic Auto-Claimer] Age gate detected (try ${attempt}); clicking "Continue".`
          );
          ageGateClicked = true;
          continueBtn.click();
          await sleep(POLL_INTERVAL_MS);
          continue;
        }
      }

      const ownedLabel = hasExactVisibleLabel(["In Library", "Owned"]);
      if (ownedLabel) {
        console.log(
          `[Epic Auto-Claimer] Detected "${ownedLabel}" on store page (try ${attempt}).`
        );
        await sendGameDone(autoClaimId);
        return;
      }

      if (!getClicked) {
        const getBtn = findClickableByExactText("Get");
        if (getBtn && isEnabledButton(getBtn)) {
          console.log(
            `[Epic Auto-Claimer] Clicking "Get" button (try ${attempt}).`
          );
          await chrome.storage.local.set({
            activeClaimGameId: autoClaimId,
            activeClaimUntil: Date.now() + ACTIVE_CLAIM_WINDOW_MS,
          });
          getClicked = true;
          getBtn.click();
          console.log(
            "[Epic Auto-Claimer] Waiting for checkout iframe (/purchase)..."
          );
        }
      }

      await sleep(POLL_INTERVAL_MS);
    }

    console.log(
      `[Epic Auto-Claimer] Store page polling finished (getClicked=${getClicked}).`
    );
  }

  async function runPurchaseFlow(autoClaimId) {
    console.log("[Epic Auto-Claimer] Checkout (/purchase) flow started.");
    let placeOrderClicked = false;

    for (let attempt = 1; attempt <= PURCHASE_MAX_TRIES; attempt += 1) {
      const blocker = detectCaptchaOrLogin();
      if (blocker) {
        console.warn(
          `[Epic Auto-Claimer] Stopping in checkout: ${blocker}. Leaving tab open for manual intervention.`
        );
        return;
      }

      const bodyText = normalizeText(document.body?.innerText || "");
      if (/\b(thank you|order complete)\b/i.test(bodyText)) {
        console.log(
          `[Epic Auto-Claimer] Order confirmation detected (try ${attempt}).`
        );
        await sendGameDone(autoClaimId);
        return;
      }

      if (!placeOrderClicked) {
        const placeOrderBtn = findClickableByExactText("Place Order");
        if (placeOrderBtn && isEnabledButton(placeOrderBtn)) {
          const check = isZeroOrFreeTotalConfirmed();
          if (!check.ok) {
            console.error(
              `[Epic Auto-Claimer] SAFETY GUARD BLOCKED "Place Order": ${check.reason}`
            );
            return;
          }
          console.log(
            `[Epic Auto-Claimer] Zero/free total confirmed (${check.matched}). Clicking "Place Order" (try ${attempt}).`
          );
          placeOrderClicked = true;
          placeOrderBtn.click();
        }
      }

      await sleep(POLL_INTERVAL_MS);
    }

    console.warn(
      `[Epic Auto-Claimer] Checkout polling timed out (placeOrderClicked=${placeOrderClicked}).`
    );
  }

  async function main() {
    const url = new URL(location.href);
    const autoClaimId = url.searchParams.get("autoClaimId");
    const isPurchasePage = url.pathname.includes("/purchase");
    const isStorePage = /\/p\//.test(url.pathname) && !isPurchasePage;

    const { activeClaimUntil = 0 } = await chrome.storage.local.get(
      "activeClaimUntil"
    );
    const inActiveClaimWindow =
      isPurchasePage && Date.now() < Number(activeClaimUntil || 0);

    if (!autoClaimId && !inActiveClaimWindow) {
      return;
    }

    window.__epicAutoClaimerStarted = true;

    if (isPurchasePage) {
      await runPurchaseFlow(autoClaimId);
    } else if (isStorePage && window === window.top && autoClaimId) {
      await runStorePageFlow(autoClaimId);
    }
  }

  main().catch((err) => {
    console.error("[Epic Auto-Claimer] Content script error:", err);
  });
})();

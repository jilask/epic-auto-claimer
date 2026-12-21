(() => {
  if (window.__epicAutoClaimerStarted) {
    return;
  }

  const POLL_INTERVAL_MS = 1500;
  const STORE_MAX_TRIES = 25;
  const PURCHASE_MAX_TRIES = 30;
  const ACTIVE_CLAIM_WINDOW_MS = 2 * 60 * 1000;
  const CHECKOUT_BUTTON_LABELS = ["Place Order", "Add to Library"];
  const CURRENCY_PART =
    "(?:(?:us|ca|au|nz|hk|s|nt|r)\\s*\\$|[$€£¥₹₩₺₽₱₫฿]|\\b(?:usd|eur|gbp|inr|jpy|cad|aud|nzd|hkd|sgd|brl|chf|krw|rub|try|php|vnd|thb|rm|kr)\\b|zł)";

  const ZERO_PRICE_ONLY_RE = new RegExp(
    `^(?:free|${CURRENCY_PART}\\s*0(?:[.,]0{1,2})?|0(?:[.,]0{1,2})?\\s*${CURRENCY_PART})$`,
    "i"
  );
  const ZERO_PRICE_TOKEN_RE = new RegExp(
    `(?:^|[\\s:(\\[])(?:free|${CURRENCY_PART}\\s*0(?:[.,]0{1,2})?|0(?:[.,]0{1,2})?\\s*${CURRENCY_PART})(?:$|[\\s.,)\\]])`,
    "i"
  );
  const NON_ZERO_PRICE_RE = new RegExp(
    `(?:${CURRENCY_PART}\\s*(?:0*[1-9][\\d,]*(?:[.,]\\d{1,2})?|0+[.,](?:0[1-9]|[1-9]\\d?))|(?:0*[1-9][\\d,]*(?:[.,]\\d{1,2})?|0+[.,](?:0[1-9]|[1-9]\\d?))\\s*${CURRENCY_PART})`,
    "i"
  );
  const ANY_PRICE_TOKEN_RE = new RegExp(
    `(?:${ZERO_PRICE_TOKEN_RE.source}|${NON_ZERO_PRICE_RE.source})`,
    "i"
  );
  const FREE_CHECKOUT_PHRASE_RE = /\bthis is free\b/i;
  const ORDER_CONFIRM_RE =
    /\b(thank you|thanks for your order|order complete|added to (?:your )?library|now in your library|you now own)\b/i;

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

  function findClickableByExactTexts(targetTexts, root = document) {
    const targets = new Set(targetTexts.map((t) => t.toLowerCase()));
    const selectorGroups = [
      'button, [role="button"], a[role="button"]',
      '[data-testid*="purchase"], [data-testid*="cta"]',
    ];
    for (const selector of selectorGroups) {
      const candidates = root.querySelectorAll(selector);
      for (const el of candidates) {
        if (!isVisible(el)) continue;
        const text = normalizeText(el.innerText || el.textContent).toLowerCase();
        if (targets.has(text)) {
          return { el, label: normalizeText(el.innerText || el.textContent) };
        }
      }
    }
    return null;
  }

  function findClickableByExactText(targetText, root = document) {
    return findClickableByExactTexts([targetText], root)?.el || null;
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

  function isZeroOrFreeTotalConfirmed(
    root = document,
    { allowStreamlinedFree = false } = {}
  ) {
    // 1. Prefer explicit total rows inside order summary / purchase containers.
    const summarySelectors = [
      '[class*="order-summary" i]',
      '[class*="payment-summary" i]',
      '[class*="price-summary" i]',
      '[data-testid*="summary" i]',
      '[data-testid*="total" i]',
    ];
    const containers = root.querySelectorAll(summarySelectors.join(", "));
    const candidateTexts = [];

    for (const container of containers) {
      if (!isVisible(container)) continue;
      const lines = (container.innerText || "")
        .split("\n")
        .map(normalizeText)
        .filter(Boolean);
      for (let i = 0; i < lines.length; i += 1) {
        if (
          /\b(total|you pay|order total)\b/i.test(lines[i]) &&
          !/\bsubtotal\b/i.test(lines[i])
        ) {
          // Only pull in the next line when the total line itself has no price token.
          const candidate = ANY_PRICE_TOKEN_RE.test(lines[i])
            ? lines[i]
            : [lines[i], lines[i + 1] || ""].join(" ").trim();
          candidateTexts.push(candidate);
        }
      }
    }

    // 2. Fallback: scan visible elements whose text directly mentions "Total" / "You Pay".
    if (candidateTexts.length === 0) {
      const blocks = root.querySelectorAll("div, p, li, tr, dl, section");
      for (const el of blocks) {
        if (!isVisible(el)) continue;
        const text = normalizeText(el.innerText || "");
        if (
          text.length > 0 &&
          text.length <= 80 &&
          /\b(total|you pay|order total)\b/i.test(text) &&
          !/\bsubtotal\b/i.test(text)
        ) {
          candidateTexts.push(text);
        }
      }
    }

    if (candidateTexts.length > 0) {
      // Check from the most specific / final matching total row.
      for (let i = candidateTexts.length - 1; i >= 0; i -= 1) {
        const text = candidateTexts[i];
        if (NON_ZERO_PRICE_RE.test(text)) {
          return {
            ok: false,
            hardBlock: true,
            reason: `Non-zero amount detected in total row: "${text}"`,
          };
        }
        if (ZERO_PRICE_TOKEN_RE.test(text)) {
          return { ok: true, matched: text };
        }
      }

      return {
        ok: false,
        hardBlock: false,
        reason: `Total row did not confirm zero/free: ${candidateTexts.join(" | ")}`,
      };
    }

    // 3. Streamlined free checkout (e.g. Epic /checkout "Add to library" screen):
    //    No "Total" / "You Pay" row exists; require zero non-zero prices anywhere
    //    in the checkout scope plus an explicit free/zero-price indicator.
    const scopeEl = root === document ? document.body : root;
    const scopeText = normalizeText(scopeEl?.innerText || "");
    if (!scopeText) {
      return {
        ok: false,
        hardBlock: false,
        reason: "No explicit Total / You Pay row found.",
      };
    }

    if (NON_ZERO_PRICE_RE.test(scopeText)) {
      const nonZeroMatch = scopeText.match(NON_ZERO_PRICE_RE)?.[0] || "unknown";
      return {
        ok: false,
        hardBlock: true,
        reason: `No Total row found and non-zero amount detected: "${nonZeroMatch}"`,
      };
    }

    const zeroMatch = scopeText.match(ZERO_PRICE_TOKEN_RE)?.[0]?.trim() || "";
    if (FREE_CHECKOUT_PHRASE_RE.test(scopeText) && zeroMatch) {
      return {
        ok: true,
        matched: `streamlined free checkout ("This is free", "${zeroMatch}")`,
      };
    }

    if (allowStreamlinedFree) {
      const els = root.querySelectorAll("span, div, p, strong, h1, h2, h3, h4");
      for (const el of els) {
        if (el.children.length > 0 || !isVisible(el)) continue;
        const text = normalizeText(el.innerText || "");
        if (ZERO_PRICE_ONLY_RE.test(text)) {
          return {
            ok: true,
            matched: `streamlined free checkout ("${text}", no non-zero amount)`,
          };
        }
      }
    }

    return {
      ok: false,
      hardBlock: false,
      reason: "No explicit Total / You Pay row found.",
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
    let inlineCheckoutClicked = false;
    let lastInlineGuardReason = "";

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
            "[Epic Auto-Claimer] Waiting for checkout iframe (/purchase) or inline checkout..."
          );
        }
      } else {
        const bodyText = normalizeText(document.body?.innerText || "");
        if (inlineCheckoutClicked && ORDER_CONFIRM_RE.test(bodyText)) {
          console.log(
            `[Epic Auto-Claimer] Inline order confirmation detected (try ${attempt}).`
          );
          await sendGameDone(autoClaimId);
          return;
        }

        const inlineRoot = document.querySelector("#webPurchaseContainer");
        if (inlineRoot && !inlineCheckoutClicked) {
          const checkoutMatch = findClickableByExactTexts(
            CHECKOUT_BUTTON_LABELS,
            inlineRoot
          );
          if (checkoutMatch && isEnabledButton(checkoutMatch.el)) {
            const allowStreamlinedFree =
              checkoutMatch.label.toLowerCase() === "add to library";
            const check = isZeroOrFreeTotalConfirmed(inlineRoot, {
              allowStreamlinedFree,
            });
            if (!check.ok) {
              if (check.hardBlock) {
                console.error(
                  `[Epic Auto-Claimer] SAFETY GUARD BLOCKED "${checkoutMatch.label}": ${check.reason}`
                );
                return;
              }
              if (check.reason !== lastInlineGuardReason) {
                lastInlineGuardReason = check.reason;
                console.warn(
                  `[Epic Auto-Claimer] Waiting for zero/free total before clicking "${checkoutMatch.label}": ${check.reason}`
                );
              }
            } else {
              console.log(
                `[Epic Auto-Claimer] Zero/free total confirmed inline (${check.matched}). Clicking "${checkoutMatch.label}" (try ${attempt}).`
              );
              inlineCheckoutClicked = true;
              checkoutMatch.el.click();
            }
          }
        }
      }

      await sleep(POLL_INTERVAL_MS);
    }

    const purchaseIframe = document.querySelector("#webPurchaseContainer iframe");
    if (purchaseIframe?.src) {
      try {
        const iframeUrl = new URL(purchaseIframe.src);
        console.log(
          `[Epic Auto-Claimer] Store page polling finished (getClicked=${getClicked}, inlineCheckoutClicked=${inlineCheckoutClicked}, iframe=${iframeUrl.origin}${iframeUrl.pathname}).`
        );
        return;
      } catch {
        // Fall through to default log if src is non-URL.
      }
    }
    console.log(
      `[Epic Auto-Claimer] Store page polling finished (getClicked=${getClicked}, inlineCheckoutClicked=${inlineCheckoutClicked}).`
    );
  }

  async function runPurchaseFlow(autoClaimId) {
    console.log(
      `[Epic Auto-Claimer] Checkout flow started at ${location.origin}${location.pathname}.`
    );
    let submitClicked = false;
    let lastGuardReason = "";

    for (let attempt = 1; attempt <= PURCHASE_MAX_TRIES; attempt += 1) {
      const blocker = detectCaptchaOrLogin();
      if (blocker) {
        console.warn(
          `[Epic Auto-Claimer] Stopping in checkout: ${blocker}. Leaving tab open for manual intervention.`
        );
        return;
      }

      const bodyText = normalizeText(document.body?.innerText || "");
      if (
        ORDER_CONFIRM_RE.test(bodyText) ||
        (submitClicked && /\b(in library|owned)\b/i.test(bodyText))
      ) {
        console.log(
          `[Epic Auto-Claimer] Order confirmation detected (try ${attempt}).`
        );
        await sendGameDone(autoClaimId);
        return;
      }

      if (!submitClicked) {
        const submitMatch = findClickableByExactTexts(CHECKOUT_BUTTON_LABELS);
        if (submitMatch && isEnabledButton(submitMatch.el)) {
          const allowStreamlinedFree =
            submitMatch.label.toLowerCase() === "add to library";
          const check = isZeroOrFreeTotalConfirmed(document, {
            allowStreamlinedFree,
          });
          if (!check.ok) {
            if (check.hardBlock) {
              console.error(
                `[Epic Auto-Claimer] SAFETY GUARD BLOCKED "${submitMatch.label}": ${check.reason}`
              );
              return;
            }
            if (check.reason !== lastGuardReason) {
              lastGuardReason = check.reason;
              console.warn(
                `[Epic Auto-Claimer] Waiting for zero/free total before clicking "${submitMatch.label}": ${check.reason}`
              );
            }
          } else {
            console.log(
              `[Epic Auto-Claimer] Zero/free total confirmed (${check.matched}). Clicking "${submitMatch.label}" (try ${attempt}).`
            );
            submitClicked = true;
            submitMatch.el.click();
          }
        }
      }

      await sleep(POLL_INTERVAL_MS);
    }

    console.warn(
      `[Epic Auto-Claimer] Checkout polling timed out (submitClicked=${submitClicked}).`
    );
  }

  async function main() {
    const url = new URL(location.href);
    const autoClaimId = url.searchParams.get("autoClaimId");
    const isPurchasePage = /\/(purchase|checkout)\b/i.test(url.pathname);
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

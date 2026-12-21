const PROMOTIONS_URL =
  "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US";
const CHECK_ALARM_NAME = "epic-free-games-check";
const QUEUE_ALARM_NAME = "epic-free-games-next";
const CHECK_INTERVAL_MINUTES = 360;
const ACTIVE_CLAIM_WINDOW_MS = 2 * 60 * 1000;
const NEXT_GAME_DELAY_MINUTES = 0.75; // 45 seconds between games

async function ensureSchedule() {
  const existing = await chrome.alarms.get(CHECK_ALARM_NAME);
  if (!existing) {
    await chrome.alarms.create(CHECK_ALARM_NAME, {
      periodInMinutes: CHECK_INTERVAL_MINUTES,
    });
  }
}

function getActiveFreeGames(data, nowMs = Date.now()) {
  const elements = data?.data?.Catalog?.searchStore?.elements;
  if (!Array.isArray(elements)) {
    return [];
  }

  return elements.filter((game) => {
    const discountPrice = game?.price?.totalPrice?.discountPrice;
    if (discountPrice !== 0) {
      return false;
    }

    const promoGroups = game?.promotions?.promotionalOffers;
    if (!Array.isArray(promoGroups) || promoGroups.length === 0) {
      return false;
    }

    return promoGroups.some(
      (group) =>
        Array.isArray(group?.promotionalOffers) &&
        group.promotionalOffers.some((offer) => {
          const pct = offer?.discountSetting?.discountPercentage;
          const startMs = Date.parse(offer?.startDate);
          const endMs = Date.parse(offer?.endDate);
          return (
            pct === 0 &&
            Number.isFinite(startMs) &&
            Number.isFinite(endMs) &&
            startMs <= nowMs &&
            nowMs <= endMs
          );
        })
    );
  });
}

function resolveSlug(game) {
  const candidates = [
    game?.catalogNs?.mappings?.[0]?.pageSlug,
    game?.productSlug,
    game?.urlSlug,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const cleaned = candidate
      .replace(/\/home\/?$/i, "")
      .replace(/^\/+|\/+$/g, "")
      .trim();
    if (cleaned && cleaned !== "[]") {
      return cleaned;
    }
  }
  return "";
}

async function openNextQueuedGame() {
  const { pendingQueue = [] } = await chrome.storage.local.get("pendingQueue");
  if (!Array.isArray(pendingQueue) || pendingQueue.length === 0) {
    console.log("[Epic Auto-Claimer] Claim queue empty.");
    return;
  }

  const [next, ...rest] = pendingQueue;
  const activeClaimUntil = Date.now() + ACTIVE_CLAIM_WINDOW_MS;
  await chrome.storage.local.set({
    pendingQueue: rest,
    activeClaimUntil,
    activeClaimGameId: next.id,
  });

  const url = `https://store.epicgames.com/en-US/p/${encodeURIComponent(
    next.slug
  )}?autoClaimId=${encodeURIComponent(next.id)}`;

  console.log(
    `[Epic Auto-Claimer] Opening "${next.title}" (${next.id}) -> ${url}`
  );
  await chrome.tabs.create({ url, active: false });

  if (rest.length > 0) {
    await chrome.alarms.create(QUEUE_ALARM_NAME, {
      delayInMinutes: NEXT_GAME_DELAY_MINUTES,
    });
    console.log(
      `[Epic Auto-Claimer] Scheduled next game in 45s (${rest.length} remaining).`
    );
  }
}

async function checkAndClaim() {
  console.log("[Epic Auto-Claimer] Checking Epic Games free promotions...");
  try {
    const response = await fetch(PROMOTIONS_URL, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    const freeGames = getActiveFreeGames(data);
    console.log(
      `[Epic Auto-Claimer] Found ${freeGames.length} active free game(s).`
    );

    const { claimedIds = [] } = await chrome.storage.local.get("claimedIds");
    const claimedSet = new Set(Array.isArray(claimedIds) ? claimedIds : []);

    const toClaim = [];
    for (const game of freeGames) {
      if (!game?.id || claimedSet.has(game.id)) {
        console.log(
          `[Epic Auto-Claimer] Skipping already claimed: ${game?.title} (${game?.id})`
        );
        continue;
      }

      const slug = resolveSlug(game);
      if (!slug) {
        console.warn(
          `[Epic Auto-Claimer] Could not resolve slug for: ${game?.title} (${game?.id})`
        );
        continue;
      }

      toClaim.push({ id: game.id, slug, title: game.title || slug });
    }

    if (toClaim.length === 0) {
      console.log("[Epic Auto-Claimer] No unclaimed free games right now.");
      return { checked: freeGames.length, queued: 0 };
    }

    await chrome.alarms.clear(QUEUE_ALARM_NAME);
    await chrome.storage.local.set({ pendingQueue: toClaim });
    await openNextQueuedGame();
    return { checked: freeGames.length, queued: toClaim.length };
  } catch (err) {
    console.error("[Epic Auto-Claimer] checkAndClaim failed:", err);
    return { error: String(err) };
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await ensureSchedule();
  console.log("[Epic Auto-Claimer] Installed and alarm scheduled (360m).");
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureSchedule();
  await checkAndClaim();
});

chrome.action.onClicked.addListener(async () => {
  await checkAndClaim();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === CHECK_ALARM_NAME) {
    await checkAndClaim();
  } else if (alarm.name === QUEUE_ALARM_NAME) {
    await openNextQueuedGame();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "GAME_DONE") {
    return false;
  }

  (async () => {
    const gameId = typeof message.gameId === "string" ? message.gameId.trim() : "";
    const tabId = sender?.tab?.id;

    if (gameId) {
      const { claimedIds = [], activeClaimGameId } =
        await chrome.storage.local.get(["claimedIds", "activeClaimGameId"]);
      const list = Array.isArray(claimedIds) ? claimedIds : [];
      if (!list.includes(gameId)) {
        list.push(gameId);
      }
      const updates = { claimedIds: list };
      if (activeClaimGameId === gameId) {
        updates.activeClaimGameId = null;
      }
      await chrome.storage.local.set(updates);
      console.log(`[Epic Auto-Claimer] Recorded game as done: ${gameId}`);
    }

    if (typeof tabId === "number") {
      try {
        await chrome.tabs.remove(tabId);
        console.log(`[Epic Auto-Claimer] Closed tab ${tabId}.`);
      } catch (err) {
        console.warn(`[Epic Auto-Claimer] Tab ${tabId} already closed:`, err);
      }
    }

    sendResponse({ ok: true });
  })();

  return true;
});

globalThis.checkAndClaim = checkAndClaim;

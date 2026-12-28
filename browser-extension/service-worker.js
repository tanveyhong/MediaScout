"use strict";

const sentKeys = new Map();
const recentMediaByTab = new Map();
const pendingShareTabs = new Map();
const instagramCaptureTimers = new Map();

async function bridgeHeaders(contentType = false) {
  const {
    bridgePort = 48731,
    pairingCode = "",
    pairingCodes = {},
  } = await chrome.storage.local.get([
    "bridgePort",
    "pairingCode",
    "pairingCodes",
  ]);
  const code =
    pairingCodes[String(bridgePort)] ||
    (bridgePort === 48731 ? pairingCode : "");
  return {
    ...(contentType ? { "Content-Type": "application/json" } : {}),
    ...(code ? { "X-Media-Scout-Pairing": code } : {}),
    "X-Media-Scout-Version": chrome.runtime.getManifest().version,
  };
}

async function bridgeUrl(pathname) {
  const { bridgePort = 48731 } = await chrome.storage.local.get("bridgePort");
  return `http://127.0.0.1:${bridgePort}${pathname}`;
}

function decodedUrl(url) {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

function looksLikeAudioOnly(url) {
  return /(?:mime_type=audio|audio[_-](?:mp4|track)|\/audio\/|\.m4a(?:$|[?#])|\.mp3(?:$|[?#]))/i.test(
    decodedUrl(url),
  );
}

function mediaCodecScore(url) {
  if (looksLikeAudioOnly(url)) return -1_000;
  let score = 0;
  if (/(?:mime_type=video|video_id=|\/video\/)/i.test(decodedUrl(url))) {
    score += 70;
  }
  if (/(?:h264|avc|codec_type=0)/i.test(url)) score += 40;
  if (/(?:h265|hevc|codec_type=1)/i.test(url)) score -= 40;
  return score;
}

function recentMediaCandidates(tabId, fallback = "") {
  const now = Date.now();
  const candidates = [
    ...(recentMediaByTab.get(tabId) || []),
    ...(fallback ? [{ capturedAt: now, url: fallback }] : []),
  ].filter(
    (entry) =>
      now - entry.capturedAt < 90_000 && !looksLikeAudioOnly(entry.url),
  );
  return candidates
    .sort((left, right) => {
      const leftScore =
        mediaCodecScore(left.url) - (now - left.capturedAt) / 4_000;
      const rightScore =
        mediaCodecScore(right.url) - (now - right.capturedAt) / 4_000;
      return rightScore - leftScore;
    })
    .map((entry) => entry.url)
    .filter((url, index, all) => index === all.indexOf(url))
    .slice(0, 4);
}

function combinedMediaCandidates(tabId, payload = {}) {
  return [
    ...(Array.isArray(payload.mediaCandidates) ? payload.mediaCandidates : []),
    ...(recentMediaByTab.get(tabId) || []).map((entry) => entry.url),
  ]
    .filter((url, index, all) => url && index === all.indexOf(url))
    .slice(0, 16);
}

function preferredMediaUrl(tabId, fallback = "") {
  return recentMediaCandidates(tabId, fallback)[0] || fallback;
}

function looksLikeDouyinPageUrl(url) {
  try {
    return /(?:^|\.)douyin\.com$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

function looksLikeDouyinAsset(url, requestType = "", contextUrl = "") {
  try {
    const parsed = new URL(url);
    const fromDouyin = looksLikeDouyinPageUrl(contextUrl);
    const mediaHost =
      /(?:douyin|byte|amemv|snssdk|pstatp|volc|zjcdn|ibytedtos)/i.test(
        parsed.hostname,
      );
    return (
      (fromDouyin && requestType === "media") ||
      (mediaHost &&
        (requestType === "media" ||
          /(?:\.mp4(?:$|[?#])|mime_type=(?:video|audio)|video_id=|audio_id=|tos|playwm|play\/)/i.test(
            decodedUrl(url),
          )))
    );
  } catch {
    return false;
  }
}

function looksLikeMediaRequest(url, requestType = "") {
  if (requestType === "media") return true;
  if (
    /\.(?:jpe?g|png|webp|gif|heic|avif|svg|js|css)(?:[?#]|$)/i.test(
      new URL(url).pathname,
    )
  ) {
    return false;
  }
  return /(?:\.m3u8|\.mpd|\.mp4|\.webm|\.mov|\.m4v)(?:[?#]|$)|(?:fbcdn|scontent|cdninstagram|sb-cd|douyinvod|bytecdn|bytefcdn|mime_type=video|video_id=)/i.test(
    decodedUrl(url),
  );
}

function rememberMediaRequest(tabId, url) {
  if (tabId < 0 || !/^https?:/i.test(url)) return;
  const entries = recentMediaByTab.get(tabId) || [];
  entries.unshift({ capturedAt: Date.now(), url });
  recentMediaByTab.set(
    tabId,
    entries
      .filter(
        (entry, index, all) =>
          index === all.findIndex((candidate) => candidate.url === entry.url),
      )
      .slice(0, 32),
  );
}

function scheduleInstagramCapture(tabId) {
  if (tabId < 0) return;
  clearTimeout(instagramCaptureTimers.get(tabId));
  instagramCaptureTimers.set(
    tabId,
    setTimeout(() => {
      instagramCaptureTimers.delete(tabId);
      captureSupportedTab(tabId).catch(() => {});
    }, 1_200),
  );
}

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (looksLikeMediaRequest(details.url, details.type)) {
      rememberMediaRequest(details.tabId, details.url);
      const likelyVideo =
        details.type === "media" ||
        /(?:mime_type=video|video_id=|\/t\d+\/f\d+\/m\d+\/)/i.test(
          decodedUrl(details.url),
        );
      if (likelyVideo && details.tabId >= 0) {
        chrome.tabs
          .get(details.tabId)
          .then((tab) => {
            if (/^https?:\/\/(?:www\.)?instagram\.com\//i.test(tab.url || "")) {
              scheduleInstagramCapture(details.tabId);
            }
          })
          .catch(() => {});
      }
    }
  },
  {
    urls: ["<all_urls>"],
    types: ["media", "xmlhttprequest", "other"],
  },
);

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (
      details.tabId < 0 ||
      !looksLikeDouyinAsset(
        details.url,
        details.type,
        details.initiator || details.documentUrl || details.originUrl || "",
      )
    )
      return;
    rememberMediaRequest(details.tabId, details.url);
  },
  {
    urls: [
      "https://*.douyin.com/*",
      "https://*.douyinvod.com/*",
      "https://*.bytecdn.cn/*",
      "https://*.bytefcdn.com/*",
      "https://*.amemv.com/*",
      "https://*.snssdk.com/*",
      "https://*.pstatp.com/*",
      "https://*.volccdn.com/*",
      "https://*.zjcdn.com/*",
    ],
    types: ["media", "xmlhttprequest", "other"],
  },
);

function pageKey(url, mediaUrl = "") {
  try {
    const parsed = new URL(url);
    const media = mediaUrl ? new URL(mediaUrl) : null;
    const modalId = parsed.searchParams.get("modal_id") || "";
    return `${parsed.hostname.toLowerCase()}${parsed.pathname}:${modalId || media?.pathname || ""}`;
  } catch {
    return url;
  }
}

function isWebPage(url) {
  return /^https?:\/\//i.test(url);
}

// Pages that Media Scout can resolve before anything has played on them.
const RESOLVABLE_PAGES = [
  /^(?:www\.)?instagram\.com\/(?:p|reel|reels|tv)\/[\w-]+/i,
  /^(?:www\.)?bilibili\.com\/video\/BV[a-z0-9]+/i,
  /^(?:www\.)?douyin\.com\/video\/\d+/i,
  /^v\.douyin\.com\/[\w-]+/i,
  /^(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/)[\w-]{11}/i,
  /^youtu\.be\/[\w-]{11}/i,
  /^(?:www\.)?reanime\.to\/watch\//i,
  /^(?:www\.)?nnyy\.in\/dianying\/\d+\.html/i,
  /^(?:[\w-]+\.)*archive\.org\/(?:details|download)\//i,
  /^(?:[\w-]+\.)*(?:wikimedia|wikipedia)\.org\/wiki\/File:/i,
];

function resolvablePage(url, authorizedDomains = []) {
  if (!isWebPage(url)) return false;
  const { host, hostname, pathname, search } = new URL(url);
  return (
    RESOLVABLE_PAGES.some((page) => page.test(host + pathname + search)) ||
    authorizedDomains.some(
      (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
    )
  );
}

function browserSafe(url) {
  try {
    const parsed = new URL(url);
    return (
      ["http:", "https:"].includes(parsed.protocol) &&
      !parsed.searchParams.has("bytestart") &&
      !parsed.searchParams.has("byteend")
    );
  } catch {
    return false;
  }
}

async function resolvePage(pageUrl, media = {}) {
  if (!isWebPage(pageUrl)) return false;
  // The app only hears about pages it can use, not everything that is visited.
  if (!media.requested && !media.mediaUrl && !media.manifestText) {
    const { authorizedDomains } =
      await chrome.storage.local.get("authorizedDomains");
    if (!resolvablePage(pageUrl, authorizedDomains)) return false;
  }
  const key = pageKey(pageUrl, media.mediaUrl);
  const previous = sentKeys.get(key) || 0;
  if (Date.now() - previous < 30_000) return false;
  sentKeys.set(key, Date.now());

  try {
    const response = await fetch(await bridgeUrl("/resolve"), {
      method: "POST",
      headers: await bridgeHeaders(true),
      body: JSON.stringify({
        manifestText: media.manifestText || "",
        mediaUrl: media.mediaUrl || "",
        mediaCandidates:
          media.mediaCandidates ||
          (recentMediaByTab.get(media.tabId) || [])
            .map((entry) => entry.url)
            .slice(0, 16),
        pageUrl,
        thumbnail: media.thumbnail || "",
        title: media.title || "",
      }),
    });
    await chrome.storage.local.set({
      bridgeOnline: response.ok,
      lastCaptureAt: response.ok ? Date.now() : 0,
    });
    if (!response.ok) sentKeys.delete(key);
    return response.ok;
  } catch {
    sentKeys.delete(key);
    await chrome.storage.local.set({ bridgeOnline: false });
    return false;
  }
}

// Runs here, not in the popup: the popup closes as soon as the app takes focus.
async function pairWithApp(port) {
  const base = `http://127.0.0.1:${port}/pair-request`;
  const report = (state) =>
    chrome.storage.local.set({ pairState: { port, ...state } });
  try {
    const response = await fetch(base, { method: "POST" });
    if (!response.ok) {
      await report({
        status: response.status === 429 ? "busy" : "unsupported",
      });
      return;
    }
    const { number, requestId } = await response.json();
    await report({ number, status: "pending" });
    await chrome.action.setBadgeText({ text: number });
    const deadline = Date.now() + 65_000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      const poll = await fetch(`${base}/${requestId}`, { cache: "no-store" });
      const { status, token } = await poll.json();
      if (status === "pending") {
        // Extension API calls keep the worker alive while the user decides.
        await report({ number, status });
        continue;
      }
      if (status === "approved") {
        const { pairingCodes = {} } =
          await chrome.storage.local.get("pairingCodes");
        await chrome.storage.local.set({
          pairingCodes: { ...pairingCodes, [String(port)]: token },
        });
      }
      await report({ status });
      return;
    }
    await report({ status: "expired" });
  } catch {
    await report({ status: "offline" });
  } finally {
    await chrome.action.setBadgeText({ text: "" });
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (
    message?.type === "pair" &&
    sender.url === chrome.runtime.getURL("popup.html")
  ) {
    pairWithApp(message.port);
    return;
  }
  if (message?.type === "capture-active") {
    (async () => {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (!tab?.id) {
        sendResponse({ ok: false, candidates: [] });
        return;
      }
      const payload = await chrome.tabs
        .sendMessage(tab.id, { type: "capture-now" })
        .catch(() => ({}));
      const networkMedia = preferredMediaUrl(tab.id, payload?.mediaUrl);
      const allCandidates = combinedMediaCandidates(tab.id, payload);
      const candidates = [...new Set([networkMedia, ...allCandidates])].filter(
        (url) => /^https?:/i.test(url),
      );
      sendResponse({ ok: candidates.length > 0, candidates });
      resolvePage(tab.url || payload?.pageUrl || "", {
        ...payload,
        mediaCandidates: allCandidates,
        mediaUrl: networkMedia,
        requested: true,
      }).catch(() => {});
    })();
    return true;
  }
  if (message?.type !== "media-played") return;
  const networkMedia = preferredMediaUrl(sender.tab?.id, message.mediaUrl);
  const allCandidates = combinedMediaCandidates(sender.tab?.id, message);
  (async () => {
    const resolved = await resolvePage(
      sender.tab?.url || message.pageUrl || "",
      {
        ...message,
        mediaCandidates: allCandidates,
        mediaUrl: networkMedia,
      },
    );
    if (resolved && pendingShareTabs.has(sender.tab?.id)) {
      await finishPendingShareTab(sender.tab.id);
    }
  })();
});

async function finishPendingShareTab(tabId) {
  const pending = pendingShareTabs.get(tabId);
  if (!pending) return;
  pendingShareTabs.delete(tabId);
  await chrome.tabs.remove(tabId).catch(() => {});
  if (pending.returnTabId) {
    await chrome.tabs
      .update(pending.returnTabId, { active: true })
      .catch(() => {});
  }
}

async function tryPendingShareTab(tabId) {
  const pending = pendingShareTabs.get(tabId);
  if (!pending) return;
  if (Date.now() - pending.startedAt > 18_000) {
    await finishPendingShareTab(tabId);
    return;
  }
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) {
    pendingShareTabs.delete(tabId);
    return;
  }
  await chrome.tabs
    .sendMessage(tabId, { autoplay: true, type: "capture-now" })
    .catch(() => ({}));
  await new Promise((resolve) => setTimeout(resolve, 900));
  const payload = await chrome.tabs
    .sendMessage(tabId, { type: "capture-now" })
    .catch(() => ({}));
  const networkMedia = preferredMediaUrl(tabId, payload?.mediaUrl);
  const allCandidates = combinedMediaCandidates(tabId, payload);
  if (networkMedia) {
    const resolved = await resolvePage(tab.url || payload?.pageUrl || "", {
      ...payload,
      mediaCandidates: allCandidates,
      mediaUrl: networkMedia,
    });
    if (resolved) {
      await finishPendingShareTab(tabId);
      return;
    }
  }
  setTimeout(() => tryPendingShareTab(tabId), 1_500);
}

async function captureSupportedTab(tabId, tabUrl = "") {
  const tab = tabUrl
    ? { id: tabId, url: tabUrl }
    : await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.id || !isWebPage(tab.url || "")) return;
  const payload = await chrome.tabs
    .sendMessage(tab.id, { type: "capture-now" })
    .catch(() => ({}));
  const networkMedia = preferredMediaUrl(tab.id, payload?.mediaUrl);
  const allCandidates = combinedMediaCandidates(tab.id, payload);
  await resolvePage(tab.url || payload?.pageUrl || "", {
    ...payload,
    mediaCandidates: allCandidates,
    mediaUrl: networkMedia,
    tabId: tab.id,
  });
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && pendingShareTabs.has(tabId)) {
    setTimeout(() => tryPendingShareTab(tabId), 1_200);
  }
  if (
    (changeInfo.status === "complete" || typeof changeInfo.url === "string") &&
    isWebPage(changeInfo.url || tab.url || "")
  ) {
    setTimeout(() => captureSupportedTab(tabId), 900);
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  setTimeout(() => captureSupportedTab(tabId), 350);
});

let polling = false;
let pollTimer = 0;

async function pollCommands() {
  if (polling) return;
  polling = true;
  clearTimeout(pollTimer);
  try {
    const response = await fetch(await bridgeUrl("/commands"), {
      cache: "no-store",
      headers: await bridgeHeaders(),
    });
    if (response.ok) {
      const payload = await response.json();
      for (const command of payload.commands || []) {
        if (command.type === "open-media" && browserSafe(command.url)) {
          await chrome.tabs.create({ active: true, url: command.url });
        } else if (command.type === "capture-active") {
          const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true,
          });
          if (tab?.id) {
            const payload = await chrome.tabs
              .sendMessage(tab.id, { type: "capture-now" })
              .catch(() => ({}));
            const networkMedia = preferredMediaUrl(tab.id, payload?.mediaUrl);
            const allCandidates = combinedMediaCandidates(tab.id, payload);
            await resolvePage(tab.url || payload?.pageUrl || "", {
              ...payload,
              mediaCandidates: allCandidates,
              mediaUrl: networkMedia,
              requested: true,
            });
          }
        } else if (
          command.type === "resolve-douyin-share" &&
          isWebPage(command.url || "") &&
          /(?:^|\.)douyin\.com$/i.test(new URL(command.url).hostname)
        ) {
          const [returnTab] = await chrome.tabs.query({
            active: true,
            currentWindow: true,
          });
          const tab = await chrome.tabs.create({
            active: true,
            url: command.url,
          });
          if (tab?.id) {
            pendingShareTabs.set(tab.id, {
              returnTabId: returnTab?.id,
              startedAt: Date.now(),
            });
          }
        }
      }
      await chrome.storage.local.set({
        authorizedDomains: payload.authorizedDomains || [],
        bridgeOnline: true,
      });
    }
  } catch {
    await chrome.storage.local.set({ bridgeOnline: false });
  } finally {
    polling = false;
    pollTimer = setTimeout(pollCommands, 1500);
  }
}

// Chrome suspends an idle worker, which stops the poll loop. The alarm wakes it
// so a freshly opened Media Scout reconnects without any browsing activity.
chrome.alarms.create("bridge-poll", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "bridge-poll") pollCommands();
});

pollCommands();

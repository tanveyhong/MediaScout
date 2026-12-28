"use strict";

const sentKeys = new Map();
const recentMediaByTab = new Map();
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

// Sends what the browser saw on a page. Pages nobody asked to send go only when
// the user lets the extension send on its own, and when the app can use them.
async function resolvePage(pageUrl, media = {}) {
  if (!isWebPage(pageUrl)) return false;
  if (!media.requested) {
    const { autoSend = true } = await chrome.storage.local.get("autoSend");
    if (!autoSend) return false;
  }
  // The app only hears about pages it can use, not everything that is visited.
  if (!media.requested && !media.mediaUrl && !media.manifestText) {
    const { authorizedDomains } =
      await chrome.storage.local.get("authorizedDomains");
    if (!resolvablePage(pageUrl, authorizedDomains)) return false;
  }
  return (await sendToApp(pageUrl, media)).ok;
}

// What the app made of a page: { ok, count } or { ok: false, message }.
async function sendToApp(pageUrl, media = {}) {
  if (!isWebPage(pageUrl)) {
    return { ok: false, message: "Only web pages can be sent." };
  }
  const key = pageKey(pageUrl, media.mediaUrl);
  const previous = sentKeys.get(key) || 0;
  // Asking again is always allowed; finds from playback are sent once.
  if (!media.requested && Date.now() - previous < 30_000) {
    return { ok: false, message: "Already sent." };
  }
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
      bridgeOnline: true,
      lastCaptureAt: response.ok ? Date.now() : 0,
    });
    if (!response.ok) sentKeys.delete(key);
    const body = await response.json().catch(() => ({}));
    if (media.tabId >= 0) await markTab(media.tabId, response.ok);
    if (response.ok) return { count: body.count || 0, ok: true };
    return {
      message:
        response.status === 403
          ? "Connect this browser to Media Scout first."
          : body.reason || body.message || "Media Scout could not use this.",
      ok: false,
    };
  } catch {
    sentKeys.delete(key);
    await chrome.storage.local.set({ bridgeOnline: false });
    if (media.tabId >= 0) await markTab(media.tabId, false);
    return { message: "Media Scout is not running.", offline: true, ok: false };
  }
}

// The toolbar icon shows, for each tab, whether Media Scout got its page.
async function markTab(tabId, ok) {
  try {
    await chrome.action.setBadgeBackgroundColor({
      color: ok ? "#16a34a" : "#dc2626",
      tabId,
    });
    await chrome.action.setBadgeText({ tabId, text: ok ? "✓" : "!" });
    await chrome.action.setTitle({
      tabId,
      title: ok ? "Sent to Media Scout" : "Media Scout could not use this page",
    });
  } catch {
    // The tab closed.
  }
}

async function clearTabMark(tabId) {
  try {
    await chrome.action.setBadgeText({ tabId, text: "" });
    await chrome.action.setTitle({ tabId, title: "Media Scout Companion" });
  } catch {
    // The tab closed.
  }
}

// What a tab is playing: the page's own report and the requests seen for it.
async function tabCapture(tab) {
  const payload = await chrome.tabs
    .sendMessage(tab.id, { type: "capture-now" })
    .catch(() => ({}));
  const networkMedia = preferredMediaUrl(tab.id, payload?.mediaUrl);
  const allCandidates = combinedMediaCandidates(tab.id, payload);
  return {
    candidates: [...new Set([networkMedia, ...allCandidates])].filter((url) =>
      /^https?:/i.test(url),
    ),
    media: {
      ...payload,
      mediaCandidates: allCandidates,
      mediaUrl: networkMedia,
      tabId: tab.id,
    },
    pageUrl: tab.url || payload?.pageUrl || "",
  };
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id ? tab : null;
}

async function sendTab(tab) {
  const { media, pageUrl } = await tabCapture(tab);
  return sendToApp(pageUrl, { ...media, requested: true });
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
  const fromPopup = sender.url === chrome.runtime.getURL("popup.html");
  if (fromPopup && message?.type === "scan-active") {
    (async () => {
      const tab = await activeTab();
      if (!tab || !isWebPage(tab.url || "")) {
        sendResponse({ candidates: [], page: null });
        return;
      }
      const { authorizedDomains = [] } =
        await chrome.storage.local.get("authorizedDomains");
      const { candidates } = await tabCapture(tab);
      sendResponse({
        candidates,
        page: {
          favIconUrl: tab.favIconUrl || "",
          resolvable: resolvablePage(tab.url, authorizedDomains),
          title: tab.title || "",
          url: tab.url,
        },
      });
    })();
    return true;
  }
  if (fromPopup && message?.type === "send-page") {
    (async () => {
      const tab = await activeTab();
      sendResponse(
        tab ? await sendTab(tab) : { message: "No page to send.", ok: false },
      );
    })();
    return true;
  }
  if (fromPopup && message?.type === "send-media") {
    (async () => {
      const tab = await activeTab();
      if (!tab || !browserSafe(message.url)) {
        sendResponse({ message: "This link cannot be sent.", ok: false });
        return;
      }
      sendResponse(
        await sendToApp(tab.url || "", {
          mediaCandidates: [message.url],
          mediaUrl: message.url,
          requested: true,
          tabId: tab.id,
          title: tab.title || "",
        }),
      );
    })();
    return true;
  }
  if (message?.type !== "media-played") return;
  const networkMedia = preferredMediaUrl(sender.tab?.id, message.mediaUrl);
  const allCandidates = combinedMediaCandidates(sender.tab?.id, message);
  resolvePage(sender.tab?.url || message.pageUrl || "", {
    ...message,
    mediaCandidates: allCandidates,
    mediaUrl: networkMedia,
    tabId: sender.tab?.id ?? -1,
  });
});

async function captureSupportedTab(tabId, tabUrl = "") {
  const tab = tabUrl
    ? { id: tabId, url: tabUrl }
    : await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.id || !isWebPage(tab.url || "")) return;
  const { media, pageUrl } = await tabCapture(tab);
  await resolvePage(pageUrl, media);
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  // A new page in the tab has not been sent yet.
  if (typeof changeInfo.url === "string") clearTabMark(tabId);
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
        if (command.type === "reload") {
          // The app comes with a newer version. Reloading loads it when this
          // runs from the app's folder; once per version, in case it does not.
          const { reloadedFor } = await chrome.storage.local.get("reloadedFor");
          if (reloadedFor !== command.version) {
            await chrome.storage.local.set({ reloadedFor: command.version });
            chrome.runtime.reload();
            return;
          }
        } else if (command.type === "open-media" && browserSafe(command.url)) {
          await chrome.tabs.create({ active: true, url: command.url });
        } else if (command.type === "capture-active") {
          const tab = await activeTab();
          if (tab) await sendTab(tab);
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

// Right-click: send a link, a video or the page to Media Scout.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      contexts: ["link"],
      id: "send-link",
      title: "Send link to Media Scout",
    });
    chrome.contextMenus.create({
      contexts: ["video", "audio"],
      id: "send-media",
      title: "Send this video to Media Scout",
    });
    chrome.contextMenus.create({
      contexts: ["page"],
      id: "send-page",
      title: "Send this page to Media Scout",
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === "send-link") {
    sendToApp(info.linkUrl || "", { requested: true, tabId: tab.id });
  } else if (info.menuItemId === "send-media" && browserSafe(info.srcUrl)) {
    sendToApp(tab.url || info.pageUrl || "", {
      mediaCandidates: [info.srcUrl],
      mediaUrl: info.srcUrl,
      requested: true,
      tabId: tab.id,
      title: tab.title || "",
    });
  } else {
    // Players that stream from blob: links are read from the page instead.
    sendTab(tab);
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "send-page") return;
  const tab = await activeTab();
  if (tab) await sendTab(tab);
});

// Chrome suspends an idle worker, which stops the poll loop. The alarm wakes it
// so a freshly opened Media Scout reconnects without any browsing activity.
chrome.alarms.create("bridge-poll", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "bridge-poll") pollCommands();
});

pollCommands();

"use strict";

const $ = (selector) => document.querySelector(selector);
const status = $("#status");
const statusText = $("#statusText");
const clientInfo = $("#clientInfo");
const clientTarget = $("#clientTarget");
const notice = $("#notice");
const noticeText = $("#noticeText");
const noticeAction = $("#noticeAction");
const pageCard = $("#pageCard");
const sendPageButton = $("#sendPage");
const pageResult = $("#pageResult");
const mediaResults = $("#mediaResults");
const mediaCount = $("#mediaCount");
const rescanButton = $("#rescan");
const autoSend = $("#autoSend");
const APP_LINK = "media-scout://open";
const EXTENSION_VERSION = chrome.runtime.getManifest().version;
let pairingCodes = {};
let activeCode = "";
let connected = false;
let noticeHandler = null;

function showStatus(text, tone = "") {
  status.className = `status ${tone}`.trim();
  statusText.textContent = text;
}

// The one thing the user needs to do before sending anything, if any.
function showNotice(text, action = "", onAction = null) {
  notice.hidden = !text;
  noticeText.textContent = text;
  noticeAction.hidden = !action;
  noticeAction.disabled = false;
  noticeAction.textContent = action;
  noticeHandler = onAction;
}

function setConnected(value) {
  connected = value;
  sendPageButton.disabled = !value;
  for (const button of mediaResults.querySelectorAll(".send")) {
    button.disabled = !value;
  }
}

function showResult(element, result) {
  element.hidden = false;
  element.className = `result ${result.ok ? "ok" : "error"}`;
  element.textContent = result.ok
    ? result.count > 1
      ? `Sent. Media Scout found ${result.count} files.`
      : "Sent. It is on the Media Scout shelf."
    : result.message || "Media Scout could not use this.";
  if (result.offline) checkConnection();
}

function mediaKind(url) {
  if (/\.m3u8(?:$|[?#])/i.test(url)) return "HLS";
  if (/\.mpd(?:$|[?#])/i.test(url)) return "DASH";
  if (/(?:mime_type=audio|\.m4a(?:$|[?#])|\.mp3(?:$|[?#]))/i.test(url)) {
    return "Audio";
  }
  return "Video";
}

// The file name when the link has one worth reading, else the site.
function mediaName(url) {
  try {
    const { hostname, pathname } = new URL(url);
    const last = decodeURIComponent(pathname.split("/").pop() || "");
    return /\.[a-z0-9]{2,4}$/i.test(last) && last.length < 60
      ? `${hostname} · ${last}`
      : hostname;
  } catch {
    return "Media link";
  }
}

async function send(button, resultElement, message) {
  button.disabled = true;
  resultElement.hidden = false;
  resultElement.className = "result";
  resultElement.textContent = "Sending to Media Scout…";
  const result = await chrome.runtime
    .sendMessage(message)
    .catch(() => ({ message: "The extension did not answer.", ok: false }));
  showResult(resultElement, result);
  button.disabled = !connected;
}

function mediaItem(url) {
  const item = $("#mediaTemplate").content.firstElementChild.cloneNode(true);
  const video = item.querySelector("video");
  const result = item.querySelector(".result");
  const previewButton = item.querySelector(".preview");
  item.querySelector(".kind").textContent = mediaKind(url);
  const name = item.querySelector(".media-name");
  name.textContent = mediaName(url);
  name.title = url;
  const sendButton = item.querySelector(".send");
  sendButton.disabled = !connected;
  sendButton.addEventListener("click", () =>
    send(sendButton, result, { type: "send-media", url }),
  );
  item.querySelector(".copy").addEventListener("click", async () => {
    await navigator.clipboard.writeText(url);
    showResult(result, { ok: true });
    result.textContent = "Link copied.";
  });
  previewButton.addEventListener("click", () => {
    video.hidden = !video.hidden;
    previewButton.title = video.hidden ? "Preview" : "Hide preview";
    if (video.hidden) {
      video.pause();
      return;
    }
    if (!video.src) video.src = url;
    video.load();
  });
  video.addEventListener("error", () => {
    video.hidden = true;
    showResult(result, {
      message: "This link does not play here. Send it to Media Scout instead.",
      ok: false,
    });
  });
  item.querySelector(".save").addEventListener("click", (event) => {
    event.currentTarget.disabled = true;
    chrome.downloads.download({ saveAs: true, url });
  });
  return item;
}

function renderMedia(candidates) {
  const urls = [...new Set(candidates)].filter((url) => /^https?:/i.test(url));
  mediaCount.textContent = urls.length ? `· ${urls.length}` : "";
  if (!urls.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent =
      "Nothing playing yet. Start the video, then click Rescan.";
    mediaResults.replaceChildren(empty);
    return;
  }
  mediaResults.replaceChildren(...urls.slice(0, 12).map(mediaItem));
}

function renderPage(page) {
  pageCard.hidden = !page;
  if (!page) return;
  const { hostname } = new URL(page.url);
  $("#pageTitle").textContent = page.title || hostname;
  $("#pageHost").textContent = page.resolvable
    ? `${hostname} · Media Scout can read this site`
    : hostname;
  const icon = $("#pageIcon");
  icon.hidden = !/^(?:https?|data):/i.test(page.favIconUrl);
  if (!icon.hidden) icon.src = page.favIconUrl;
}

async function scan() {
  rescanButton.disabled = true;
  const response = await chrome.runtime
    .sendMessage({ type: "scan-active" })
    .catch(() => ({ candidates: [], page: null }));
  renderPage(response?.page);
  if (!response?.page) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Open a web page to find its media.";
    mediaResults.replaceChildren(empty);
    mediaCount.textContent = "";
  } else {
    renderMedia(response.candidates || []);
  }
  rescanButton.disabled = false;
}

function isOlder(version, other) {
  return (
    Boolean(other) && version.localeCompare(other, "en", { numeric: true }) < 0
  );
}

async function openApp() {
  noticeAction.disabled = true;
  noticeText.textContent = "Opening Media Scout…";
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  // An app link does not leave the page; the browser asks to open the app.
  if (tab?.id && /^https?:/i.test(tab.url || "")) {
    await chrome.tabs.update(tab.id, { url: APP_LINK });
  } else {
    await chrome.tabs.create({ url: APP_LINK });
  }
  const deadline = Date.now() + 40_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    if (await checkConnection()) return;
  }
  showNotice(
    "Media Scout did not open. Start it from the Start menu.",
    "Try again",
    openApp,
  );
}

function connect() {
  showNotice("Asking Media Scout…");
  chrome.runtime.sendMessage({
    port: Number(clientTarget.value),
    type: "pair",
  });
}

async function selectClient(port) {
  const code = pairingCodes[String(port)] || (port === 48731 ? activeCode : "");
  await chrome.storage.local.set({ bridgePort: port });
  try {
    const response = await fetch(`http://127.0.0.1:${port}/status`, {
      cache: "no-store",
      headers: code ? { "X-Media-Scout-Pairing": code } : {},
    });
    const payload = await response.json();
    const paired = response.ok && payload.paired;
    const channel = payload.appChannel === "local" ? "Local dev" : "Installed";
    clientInfo.textContent = `${channel}${payload.appVersion ? ` · v${payload.appVersion}` : ""}`;
    setConnected(paired);
    if (!paired) {
      showStatus("Not connected", "warn");
      showNotice(
        "Connect this browser to Media Scout. You confirm it in the app.",
        "Connect",
        connect,
      );
    } else if (isOlder(EXTENSION_VERSION, payload.appVersion)) {
      showStatus("Connected", "online");
      showNotice(
        `This extension (v${EXTENSION_VERSION}) is older than Media Scout v${payload.appVersion}.`,
        "Reload extension",
        () => chrome.runtime.reload(),
      );
    } else {
      showStatus("Connected", "online");
      showNotice("");
    }
    return paired;
  } catch {
    setConnected(false);
    clientInfo.textContent = "Not running";
    showStatus("App closed");
    showNotice(
      "Media Scout is not running. Open it to send videos.",
      "Open Media Scout",
      openApp,
    );
    return false;
  }
}

async function checkConnection() {
  const statuses = await Promise.all(
    [48731, 48732].map(async (port) => {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/status`, {
          cache: "no-store",
        });
        const payload = await response.json();
        return response.ok ? { payload, port } : null;
      } catch {
        return null;
      }
    }),
  );
  const available = statuses.filter(Boolean);
  for (const option of clientTarget.options) {
    const found = available.find((item) => item.port === Number(option.value));
    option.hidden = !found;
    if (found) {
      option.textContent = `${found.payload.appChannel === "local" ? "Local development app" : "Installed app"}${found.payload.appVersion ? ` · v${found.payload.appVersion}` : ""}`;
    }
  }
  const { bridgePort } = await chrome.storage.local.get("bridgePort");
  const selected = available.some((item) => item.port === bridgePort)
    ? bridgePort
    : available[0]?.port || bridgePort || 48731;
  clientTarget.value = String(selected);
  // Only worth choosing when both apps are running.
  clientTarget.hidden = available.length < 2;
  return selectClient(Number(selected));
}

async function showPairState(state) {
  if (!state || state.port !== Number(clientTarget.value)) return;
  if (state.status === "pending") {
    showStatus("Waiting", "warn");
    showNotice(
      `Check that Media Scout shows the number ${state.number}, then click Allow there.`,
    );
    return;
  }
  if (state.status === "approved") {
    const saved = await chrome.storage.local.get("pairingCodes");
    pairingCodes = saved.pairingCodes || {};
    await selectClient(state.port);
    return;
  }
  const messages = {
    busy: "Answer the request already open in Media Scout.",
    denied: "Media Scout declined the request.",
    expired: "The request timed out.",
    offline: "Media Scout closed before answering.",
    unsupported: "Update Media Scout to connect this extension.",
  };
  showStatus("Not connected", "warn");
  showNotice(
    messages[state.status] || messages.expired,
    "Connect again",
    connect,
  );
}

async function initialize() {
  $("#version").textContent = `Companion v${EXTENSION_VERSION}`;
  const saved = await chrome.storage.local.get([
    "autoSend",
    "pairingCode",
    "pairingCodes",
    "pairState",
  ]);
  pairingCodes = saved.pairingCodes || {};
  activeCode = saved.pairingCode || "";
  if (activeCode && !pairingCodes["48731"]) pairingCodes["48731"] = activeCode;
  autoSend.checked = saved.autoSend !== false;
  const commands = await chrome.commands.getAll().catch(() => []);
  const shortcut = commands.find(({ name }) => name === "send-page")?.shortcut;
  $("#shortcut").textContent = shortcut ? `${shortcut} sends the page` : "";
  const scanned = scan();
  const paired = await checkConnection();
  if (!paired && saved.pairState?.status === "pending") {
    await showPairState(saved.pairState);
  }
  await scanned;
}

clientTarget.addEventListener("change", () =>
  selectClient(Number(clientTarget.value)),
);
noticeAction.addEventListener("click", () => noticeHandler?.());
sendPageButton.addEventListener("click", () =>
  send(sendPageButton, pageResult, { type: "send-page" }),
);
rescanButton.addEventListener("click", scan);
autoSend.addEventListener("change", () =>
  chrome.storage.local.set({ autoSend: autoSend.checked }),
);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.pairState) {
    showPairState(changes.pairState.newValue);
  }
});
initialize().catch(() => {
  showStatus("App closed");
  renderMedia([]);
});

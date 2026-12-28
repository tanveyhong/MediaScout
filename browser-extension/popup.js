"use strict";

const status = document.querySelector("#status");
const statusText = document.querySelector("#statusText");
const connectButton = document.querySelector("#connectButton");
const captureButton = document.querySelector("#captureButton");
const mediaResults = document.querySelector("#mediaResults");
const clientTarget = document.querySelector("#clientTarget");
const clientInfo = document.querySelector("#clientInfo");
let pairingCodes = {};
let activeCode = "";

function renderMedia(candidates) {
  mediaResults.replaceChildren();
  const urls = [...new Set(candidates)].filter((url) => /^https?:/i.test(url));
  if (!urls.length) {
    const empty = document.createElement("p");
    empty.textContent = "No media detected yet. Play a video, then scan again.";
    mediaResults.append(empty);
    return 0;
  }
  for (const url of urls.slice(0, 8)) {
    const row = document.createElement("div");
    row.className = "media-item";
    const label = document.createElement("span");
    try {
      label.textContent = new URL(url).hostname;
    } catch {
      label.textContent = "Video link";
    }
    label.title = url;
    const previewButton = document.createElement("button");
    previewButton.type = "button";
    previewButton.textContent = "Preview";
    const download = document.createElement("button");
    download.type = "button";
    download.textContent = "Download";
    const video = document.createElement("video");
    video.controls = true;
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.hidden = true;
    const error = document.createElement("p");
    error.className = "preview-error";
    error.hidden = true;
    video.addEventListener("error", () => {
      error.textContent = "Preview unavailable for this link. Try Download.";
      error.hidden = false;
    });
    previewButton.addEventListener("click", () => {
      video.hidden = !video.hidden;
      previewButton.textContent = video.hidden ? "Preview" : "Hide preview";
      if (!video.src) video.src = url;
      if (!video.hidden) video.load();
      else video.pause();
    });
    download.addEventListener("click", () => {
      download.disabled = true;
      chrome.downloads.download({ url, saveAs: true });
    });
    row.append(label, previewButton, download, video, error);
    mediaResults.append(row);
  }
  return urls.length;
}

function showStatus(online, message) {
  status.classList.toggle("online", online);
  statusText.textContent = message;
}

function showConnection({ connected, detail, canConnect }) {
  connectButton.hidden = !canConnect;
  captureButton.disabled = !connected;
  clientInfo.textContent = detail;
}

function isOlder(version, other) {
  return (
    Boolean(other) && version.localeCompare(other, "en", { numeric: true }) < 0
  );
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
    const connected = response.ok && payload.paired;
    const version = payload.appVersion ? ` · v${payload.appVersion}` : "";
    showStatus(connected, connected ? "Connected" : "Not connected");
    const extensionVersion = chrome.runtime.getManifest().version;
    showConnection({
      canConnect: !connected,
      connected,
      detail: !connected
        ? "Click Connect, then Allow in Media Scout."
        : isOlder(extensionVersion, payload.appVersion)
          ? `This extension (v${extensionVersion}) is older than Media Scout${version}. Reload it on your browser's extensions page.`
          : `Media Scout${version}. Play a video to capture it.`,
    });
    return connected;
  } catch {
    showStatus(false, "Media Scout is not running");
    showConnection({
      canConnect: false,
      connected: false,
      detail: "Open the app, then reopen this popup.",
    });
    return false;
  }
}

async function showPairState(state) {
  if (!state || state.port !== Number(clientTarget.value)) return;
  if (state.status === "pending") {
    showStatus(false, "Waiting for you to click Allow");
    showConnection({
      canConnect: false,
      connected: false,
      detail: `Check that Media Scout shows the number ${state.number}.`,
    });
    return;
  }
  if (state.status === "approved") {
    const saved = await chrome.storage.local.get("pairingCodes");
    pairingCodes = saved.pairingCodes || {};
    if (await selectClient(state.port)) await detectMedia();
    return;
  }
  const messages = {
    busy: "Answer the request already open in Media Scout.",
    denied: "Media Scout declined the request.",
    expired: "The request timed out. Click Connect again.",
    offline: "Media Scout closed before answering.",
    unsupported: "Update Media Scout to connect this extension.",
  };
  showStatus(false, "Not connected");
  showConnection({
    canConnect: true,
    connected: false,
    detail: messages[state.status] || messages.expired,
  });
}

async function detectMedia() {
  const response = await chrome.runtime
    .sendMessage({ type: "capture-active" })
    .catch(() => ({ ok: false, candidates: [] }));
  const count = renderMedia(response?.candidates || []);
  showStatus(
    response?.ok !== false || count > 0,
    count
      ? `${count} media link${count === 1 ? "" : "s"} detected`
      : response?.ok === false
        ? "Could not detect media"
        : "No playable media found",
  );
  return response;
}

async function initialize() {
  const saved = await chrome.storage.local.get([
    "bridgePort",
    "pairingCode",
    "pairingCodes",
    "pairState",
  ]);
  pairingCodes = saved.pairingCodes || {};
  activeCode = saved.pairingCode || "";
  if (activeCode && !pairingCodes["48731"]) pairingCodes["48731"] = activeCode;
  const statuses = await Promise.all(
    [48731, 48732].map(async (port) => {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/status`, {
          cache: "no-store",
        });
        const payload = await response.json();
        return response.ok ? { port, payload } : null;
      } catch {
        return null;
      }
    }),
  );
  const available = statuses.filter(Boolean);
  for (const option of clientTarget.options) {
    const found = available.find((item) => item.port === Number(option.value));
    option.hidden = !found;
    if (found)
      option.textContent = `${found.payload.appChannel === "local" ? "Local dev" : "Installed"}${found.payload.appVersion ? ` · v${found.payload.appVersion}` : ""}`;
  }
  const selected = available.some((item) => item.port === saved.bridgePort)
    ? saved.bridgePort
    : available[0]?.port || saved.bridgePort || 48731;
  clientTarget.value = String(selected);
  // Only worth choosing when both apps are running.
  clientTarget.hidden = available.length < 2;
  const connected = await selectClient(Number(selected));
  if (connected) await detectMedia();
  else if (saved.pairState?.status === "pending") {
    await showPairState(saved.pairState);
  }
}

clientTarget.addEventListener("change", () =>
  selectClient(Number(clientTarget.value)),
);
connectButton.addEventListener("click", () => {
  connectButton.hidden = true;
  clientInfo.textContent = "Asking Media Scout…";
  chrome.runtime.sendMessage({
    port: Number(clientTarget.value),
    type: "pair",
  });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.pairState) {
    showPairState(changes.pairState.newValue);
  }
});
captureButton.addEventListener("click", async () => {
  captureButton.disabled = true;
  showStatus(true, "Detecting current media…");
  await detectMedia();
  captureButton.disabled = false;
});
initialize().catch(() => {
  showStatus(false, "Open Media Scout to connect");
  renderMedia([]);
});

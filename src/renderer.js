"use strict";

const clearButton = document.querySelector("#clearButton");
const forceRefreshButton = document.querySelector("#forceRefreshButton");
const resultCount = document.querySelector("#resultCount");
const emptyState = document.querySelector("#emptyState");
const resultsList = document.querySelector("#resultsList");
const selectAllMediaButton = document.querySelector("#selectAllMedia");
const saveSelectedMediaButton = document.querySelector("#saveSelectedMedia");
const dismissSelectedMediaButton = document.querySelector(
  "#dismissSelectedMedia",
);
const exportSelectedMediaButton = document.querySelector(
  "#exportSelectedMedia",
);
const resultTemplate = document.querySelector("#resultTemplate");
const toast = document.querySelector("#toast");
let installedAppVersion = "";

function compareVersions(left, right) {
  const leftParts = left.split(".").map(Number);
  const rightParts = right.split(".").map(Number);
  for (
    let index = 0;
    index < Math.max(leftParts.length, rightParts.length);
    index++
  ) {
    const difference = (leftParts[index] || 0) - (rightParts[index] || 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

function instagramPostKey(media) {
  try {
    const page = new URL(media.pageUrl);
    if (!/(^|\.)instagram\.com$/i.test(page.hostname)) return "";
    const postId = page.pathname.match(/\/(?:p|reel|reels|tv)\/([^/]+)/i)?.[1];
    const modalId = page.searchParams.get("modal_id");
    const identity = postId || modalId;
    return identity ? `instagram:${identity.toLowerCase()}` : "";
  } catch {
    return "";
  }
}
const totalSizeElement = document.querySelector("#totalSize");
const settingsTabs = document.querySelector("#settingsTabs");
const selectionBar = document.querySelector("#selectionBar");
const selectionCount = document.querySelector("#selectionCount");
const navButtons = [...document.querySelectorAll(".nav-button")];
const tabButtons = [...document.querySelectorAll(".settings-tab")];
const appViews = [...document.querySelectorAll(".app-view")];
const pinButton = document.querySelector("#pinButton");
const minimizeWindowButton = document.querySelector("#minimizeWindow");
const maximizeWindowButton = document.querySelector("#maximizeWindow");
const closeWindowButton = document.querySelector("#closeWindow");
const extensionPath = document.querySelector("#extensionPath");
const guideExtensionPath = document.querySelector("#guideExtensionPath");
const copyExtensionPathButton = document.querySelector("#copyExtensionPath");
const showExtensionFolderButton = document.querySelector(
  "#showExtensionFolder",
);
const returnToCaptureButton = document.querySelector("#returnToCapture");
const downloadDirectoryElement = document.querySelector("#downloadDirectory");
const browseDownloadDirectoryButton = document.querySelector(
  "#browseDownloadDirectory",
);
const previewDialog = document.querySelector("#previewDialog");
const closePreviewButton = document.querySelector("#closePreviewButton");
const videoPreview = document.querySelector("#videoPreview");
const audioPreview = document.querySelector("#audioPreview");
const audioPreviewWrap = document.querySelector("#audioPreviewWrap");
const previewError = document.querySelector("#previewError");
const previewTitle = document.querySelector("#previewTitle");
const previewHost = document.querySelector("#previewHost");
const previewMeta = document.querySelector("#previewMeta");
const previewDownloadButton = document.querySelector("#previewDownloadButton");
const rightsDialog = document.querySelector("#rightsDialog");
const cancelRightsButton = document.querySelector("#cancelRightsButton");
const confirmRightsButton = document.querySelector("#confirmRightsButton");
const batchUrls = document.querySelector("#batchUrls");
const batchCaptureButton = document.querySelector("#batchCaptureButton");
const clipboardSuggestion = document.querySelector("#clipboardSuggestion");
const clipboardSuggestionText = document.querySelector(
  "#clipboardSuggestionText",
);
const acceptClipboardButton = document.querySelector("#acceptClipboardButton");
const dismissClipboardButton = document.querySelector(
  "#dismissClipboardButton",
);
const historySearch = document.querySelector("#historySearch");
const historyState = document.querySelector("#historyState");
const historySort = document.querySelector("#historySort");
const historyList = document.querySelector("#historyList");
const clearHistoryButton = document.querySelector("#clearHistoryButton");
const diagnosticsContent = document.querySelector("#diagnosticsContent");
const exportDiagnosticsButton = document.querySelector("#exportDiagnostics");
const checkForUpdatesButton = document.querySelector("#checkForUpdates");
const downloadUpdateButton = document.querySelector("#downloadUpdate");
const installUpdateButton = document.querySelector("#installUpdate");
const updateStatusElement = document.querySelector("#updateStatus");
const clearPrivateDataButton = document.querySelector("#clearPrivateData");
const updateButton = document.querySelector("#updateButton");
let updateRequested = false;
let updateVersion = "";
const connectionStatus = document.querySelector("#connectionStatus");
const connectionStatusText = document.querySelector("#connectionStatusText");
const companionHealth = document.querySelector("#companionHealth");
const resetPairingButton = document.querySelector("#resetPairing");
const downloadQueueList = document.querySelector("#downloadQueueList");
const pauseAllDownloadsButton = document.querySelector("#pauseAllDownloads");
const preferenceInputs = {
  audioOnly: document.querySelector("#audioOnly"),
  authorizedDomains: document.querySelector("#authorizedDomains"),
  clipboardMonitoring: document.querySelector("#clipboardMonitoring"),
  closeBehavior: document.querySelector("#closeBehavior"),
  concurrentDownloads: document.querySelector("#concurrentDownloads"),
  filenameTemplate: document.querySelector("#filenameTemplate"),
  maxHeight: document.querySelector("#maxHeight"),
  maxFileSizeMb: document.querySelector("#maxFileSizeMb"),
  nativeNotifications: document.querySelector("#nativeNotifications"),
  openAtLogin: document.querySelector("#openAtLogin"),
  pauseOnBattery: document.querySelector("#pauseOnBattery"),
  preferH264: document.querySelector("#preferH264"),
  speedLimitKbps: document.querySelector("#speedLimitKbps"),
};

let count = 0;
let totalKnownSize = 0;
let activePreview = null;
let previewCodecTimer;
let previewCompatibilityAttempted = false;
let previewFrameDecoded = false;
let pendingRightsDownload = null;
let toastTimer;
let historyEntries = [];
let suggestedClipboardUrl = "";
const clipboardInbox = [];
let currentPreferences = {};
let downloadRightsConfirmed = false;
const capturedMedia = new Map();
const capturedInstagramPosts = new Map();
const downloadViews = new Map();
const progressSamples = new Map();

function updatePinState(pinned) {
  pinButton.classList.toggle("active", pinned);
  pinButton.setAttribute("aria-pressed", String(pinned));
  pinButton.title = pinned
    ? "Stop keeping Media Scout on top"
    : "Keep Media Scout on top";
  pinButton.setAttribute("aria-label", pinButton.title);
}

function formatBytes(bytes) {
  if (!bytes) return "Size unknown";
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  return `${(bytes / 1024 ** exponent).toFixed(exponent > 1 ? 1 : 0)} ${units[exponent]}`;
}

function showToast(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add("visible");
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 2200);
}

function registerDownloadView(url, update) {
  if (!downloadViews.has(url)) downloadViews.set(url, new Set());
  downloadViews.get(url).add(update);
}

function updateDownloadViews(url, state) {
  for (const update of downloadViews.get(url) || []) update(state);
}

async function requestDownload(media, setDownloadState = () => {}) {
  if (
    currentPreferences.maxFileSizeMb &&
    media.size > Number(currentPreferences.maxFileSizeMb) * 1024 * 1024
  ) {
    showToast("This file exceeds your configured size limit.");
    return;
  }
  setDownloadState({ mode: "preparing" });
  const subtitle =
    media.subtitles?.find((track) => track.default) ||
    media.subtitles?.find(
      (track) =>
        /^English\b/i.test(track.language || "") &&
        !/Forced/i.test(track.language || ""),
    ) ||
    media.subtitles?.[0];
  const result = await window.mediaScout.downloadMedia(
    media.url,
    media.analysis?.audioUrl || "",
    media.title || "",
    media.pageUrl || "",
    subtitle?.url || "",
  );
  if (result.needsPermission) {
    pendingRightsDownload = { media, setDownloadState };
    rightsDialog.showModal();
    return;
  }
  if (!result.ok) setDownloadState({ mode: "error" });
}

function updateCount() {
  resultCount.textContent = String(count);
  totalSizeElement.textContent = totalKnownSize
    ? `· ${formatBytes(totalKnownSize)}`
    : "";
  emptyState.style.display = count === 0 ? "grid" : "none";
  resultsList.style.display = count === 0 ? "none" : "block";
  updateSelectionBar();
}

function updateSelectionBar() {
  const selected = resultsList.querySelectorAll(
    ".media-selection:checked",
  ).length;
  selectionBar.hidden = selected === 0;
  selectionCount.textContent = `${selected} selected`;
}

async function selectView(viewName) {
  const inSettings = tabButtons.some(
    (button) => button.dataset.view === viewName,
  );
  navButtons.forEach((button) => {
    button.classList.toggle(
      "active",
      button.dataset.view === (inSettings ? "settings" : viewName),
    );
  });
  tabButtons.forEach((button) => {
    button.classList.toggle("active", button.dataset.view === viewName);
  });
  settingsTabs.hidden = !inSettings;
  appViews.forEach((view) => {
    view.classList.toggle("active", view.id === `${viewName}View`);
  });
  if (viewName === "library") {
    await Promise.all([refreshDownloadQueue(), refreshHistory()]);
  }
  if (viewName === "diagnostics") await refreshDiagnostics();
}

function element(tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function refreshConnectionStatus() {
  const status = await window.mediaScout.getExtensionStatus();
  const message = status.connected
    ? `Companion connected · ${status.appChannel === "local" ? "Local dev" : "Installed"}${status.manifestVersion ? ` · v${status.manifestVersion}` : ""}`
    : status.bridgeOnline
      ? "Extension not connected"
      : "Companion bridge offline";
  connectionStatus.classList.toggle("connected", status.connected);
  connectionStatusText.textContent = message;
  companionHealth.textContent = status.extensionAvailable
    ? message
    : "The packaged companion is missing. Reinstall Media Scout.";
}

async function refreshDownloadQueue() {
  const queue = await window.mediaScout.getDownloadQueue();
  const jobs = [...queue.active, ...queue.queued];
  downloadQueueList.replaceChildren();
  pauseAllDownloadsButton.hidden = !queue.active.length;
  jobs.forEach((job) => {
    const card = element("article", "", "history-card");
    const details = element("div");
    details.append(
      element("strong", job.title || new URL(job.url).hostname),
      element("small", job.state === "active" ? "Downloading" : "Queued"),
    );
    card.append(details);
    if (job.state === "queued") {
      const actions = element("div", "", "history-actions");
      for (const direction of ["up", "down"]) {
        const button = element(
          "button",
          direction === "up" ? "Move up" : "Move down",
          "quiet-button",
        );
        button.addEventListener("click", async () => {
          await window.mediaScout.reorderDownload(job.id, direction);
          await refreshDownloadQueue();
        });
        actions.append(button);
      }
      card.append(actions);
    }
    downloadQueueList.append(card);
  });
}

function renderHistory() {
  const query = historySearch.value.trim().toLowerCase();
  const entries = historyEntries
    .filter(
      (entry) =>
        (!historyState.value || entry.state === historyState.value) &&
        [entry.title, entry.filename, entry.pageUrl, entry.state]
          .join(" ")
          .toLowerCase()
          .includes(query),
    )
    .sort((left, right) => {
      if (historySort.value === "largest") return right.size - left.size;
      const direction = historySort.value === "oldest" ? 1 : -1;
      return (
        direction *
        (new Date(left.completedAt).getTime() -
          new Date(right.completedAt).getTime())
      );
    });
  historyList.replaceChildren();
  for (const entry of entries) {
    const card = element("article", "", "history-card");
    card.append(
      element("strong", entry.title || entry.filename),
      element(
        "span",
        `${entry.state} · ${new Date(entry.completedAt).toLocaleString()} · ${formatBytes(entry.size)}`,
      ),
      element("small", entry.pageUrl || entry.sourceUrl || ""),
    );
    if (entry.path) {
      const open = element("button", "Open file", "primary-button");
      open.addEventListener("click", () =>
        window.mediaScout.openFile(entry.path),
      );
      const button = element("button", "Show in folder", "quiet-button");
      button.addEventListener("click", () =>
        window.mediaScout.showFile(entry.path),
      );
      card.append(open, button);
    }
    if (entry.pageUrl) {
      const retry = element("button", "Resolve again", "quiet-button");
      retry.addEventListener("click", async () => {
        await window.mediaScout.resolvePage(entry.pageUrl);
        await selectView("browser");
      });
      card.append(retry);
    }
    historyList.append(card);
  }
  if (!entries.length)
    historyList.append(element("p", "No matching downloads."));
}

async function refreshHistory() {
  historyEntries = await window.mediaScout.getHistory();
  renderHistory();
}

async function refreshDiagnostics() {
  const report = await window.mediaScout.getDiagnostics();
  diagnosticsContent.replaceChildren();
  for (const [key, value] of Object.entries(report)) {
    const row = element("div", "", "diagnostic-row");
    row.append(element("strong", key), element("span", String(value)));
    diagnosticsContent.append(row);
  }
  const recoveryFiles = await window.mediaScout.getRecoverableFiles();
  for (const file of recoveryFiles) {
    const row = element("div", "", "diagnostic-row");
    row.append(
      element("strong", "Incomplete download"),
      element(
        "span",
        `${file.name} · ${new Date(file.modifiedAt).toLocaleString()}`,
      ),
    );
    const remove = element("button", "Remove incomplete file", "quiet-button");
    remove.addEventListener("click", async () => {
      await window.mediaScout.removeRecoverableFile(file.path);
      await refreshDiagnostics();
    });
    const retry = element("button", "Retry source", "primary-button");
    retry.disabled = !file.pageUrl && !file.sourceUrl;
    retry.addEventListener("click", async () => {
      const result = await window.mediaScout.retryRecoverableFile(file.path);
      if (result.ok) await selectView("browser");
      else showToast(result.message || "Recovery failed.");
    });
    row.append(retry, remove);
    diagnosticsContent.append(row);
  }
}

function closePreview() {
  clearTimeout(previewCodecTimer);
  previewError.classList.remove("loading");
  videoPreview.pause();
  audioPreview.pause();
  videoPreview.removeAttribute("src");
  videoPreview.querySelectorAll("track").forEach((track) => track.remove());
  audioPreview.removeAttribute("src");
  videoPreview.load();
  audioPreview.load();
  activePreview = null;
  previewDialog.close();
}

function openPreview(media) {
  clearTimeout(previewCodecTimer);
  previewCompatibilityAttempted = false;
  previewFrameDecoded = false;
  activePreview = media;
  const isAudio = media.mime.startsWith("audio/");
  previewTitle.textContent =
    media.title || `${isAudio ? "Audio" : "Video"} preview`;
  previewHost.textContent = media.label || (isAudio ? "Audio" : "Video");
  previewMeta.textContent = `${media.extension || media.mime} • ${formatBytes(media.size)}`;
  previewError.textContent = "";
  previewError.style.display = "none";
  previewError.classList.remove("loading");
  videoPreview.style.display = isAudio ? "none" : "block";
  audioPreviewWrap.style.display = isAudio ? "flex" : "none";

  const player = isAudio ? audioPreview : videoPreview;
  const subtitle =
    media.subtitles?.find((track) => track.default) ||
    media.subtitles?.find(
      (track) =>
        /^English\b/i.test(track.language || "") &&
        !/Forced/i.test(track.language || ""),
    ) ||
    media.subtitles?.[0];
  videoPreview.querySelectorAll("track").forEach((track) => track.remove());
  if (!isAudio && subtitle?.url) {
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.label = subtitle.language || "Subtitle";
    track.srclang = /^English\b/i.test(track.label) ? "en" : "und";
    track.src = subtitle.url;
    track.default = true;
    videoPreview.append(track);
  }
  previewDialog.showModal();
  const videoCodec = media.analysis?.videoCodec || "";
  const isHls =
    media.extension === ".m3u8" ||
    ["application/vnd.apple.mpegurl", "application/x-mpegurl"].includes(
      media.mime,
    );
  if (
    !isAudio &&
    (isHls || (videoCodec && !/^(?:h264|avc)/i.test(videoCodec)))
  ) {
    previewCompatibilityAttempted = true;
    videoPreview.style.display = "none";
    previewError.textContent = "Loading preview…";
    previewError.style.display = "grid";
    previewError.classList.add("loading");
    window.mediaScout
      .prepareCompatiblePreview(media.url, media.analysis?.audioUrl)
      .then((result) => {
        if (!activePreview) return;
        previewError.classList.remove("loading");
        if (!result.ok) {
          previewError.textContent =
            "Preview unavailable. You can still save the media.";
          return;
        }
        videoPreview.style.display = "block";
        videoPreview.src = result.url;
        videoPreview.load();
        videoPreview.play().catch(() => {});
      });
    return;
  }
  player.src = media.url;
  if (!isAudio && media.analysis?.audioUrl) {
    audioPreview.src = media.analysis.audioUrl;
    audioPreview.load();
  }
  player.load();
  player.play().catch(() => {});
}

function createMediaCard(media) {
  const fragment = resultTemplate.content.cloneNode(true);
  const card = fragment.querySelector(".media-card");
  const selection = document.createElement("input");
  selection.type = "checkbox";
  selection.className = "media-selection";
  selection.setAttribute("aria-label", "Select captured media");
  card.prepend(selection);
  card.dataset.mediaUrl = media.url;
  const isAudio = media.mime.startsWith("audio/");
  const type = isAudio ? "Audio" : "Video";
  const previewTile = fragment.querySelector(".preview-tile");
  const thumbnail = fragment.querySelector(".media-thumbnail");
  const qualityControl = fragment.querySelector(".quality-control");
  const qualitySelect = fragment.querySelector(".quality-select");
  const sizeElement = fragment.querySelector(".media-size");
  const downloadButton = fragment.querySelector(".download-button");
  const cancelDownloadButton = fragment.querySelector(".cancel-download");
  const pauseDownloadButton = fragment.querySelector(".pause-download");
  const downloadLabel = fragment.querySelector(".download-label");
  const downloadStatusLabel = fragment.querySelector(".download-status-label");
  const downloadPercent = fragment.querySelector(".download-percent");
  const downloadFill = fragment.querySelector(".download-fill");
  let cardMedia = media;
  let variants = media.variants?.length
    ? media.variants
    : [qualityOption(media)];
  if (currentPreferences.maxHeight) {
    const limited = variants.filter(
      (variant) =>
        !variant.height ||
        variant.height <= Number(currentPreferences.maxHeight),
    );
    if (limited.length) variants = limited;
  }
  const setDownloadState = ({
    detail = "",
    mode = "idle",
    percent = 0,
  } = {}) => {
    card.dataset.downloadState = mode;
    downloadButton.disabled = ["preparing", "downloading"].includes(mode);
    cancelDownloadButton.hidden = ![
      "queued",
      "preparing",
      "downloading",
    ].includes(mode);
    pauseDownloadButton.hidden = mode !== "downloading";
    downloadFill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
    downloadPercent.textContent =
      mode === "downloading" ? `${Math.round(percent)}%` : "";
    if (mode === "queued") {
      downloadLabel.textContent = "Queued";
      downloadStatusLabel.textContent =
        "Waiting for an available download slot";
    } else if (mode === "preparing") {
      downloadLabel.textContent = "Preparing";
      downloadStatusLabel.textContent = "Preparing download…";
    } else if (mode === "downloading") {
      downloadLabel.textContent = "Downloading";
      downloadStatusLabel.textContent = detail || "Downloading media";
    } else if (mode === "saved") {
      downloadLabel.textContent = "Saved";
      downloadStatusLabel.textContent = "Saved to your download folder";
      downloadPercent.textContent = "100%";
      downloadFill.style.width = "100%";
    } else if (mode === "error") {
      downloadLabel.textContent = "Retry";
      downloadStatusLabel.textContent = "Download failed";
    } else {
      downloadLabel.textContent = "Save";
      downloadStatusLabel.textContent = "";
      downloadPercent.textContent = "";
      downloadFill.style.width = "0%";
    }
  };
  const selectedMedia = () => {
    const variant = variants[Number(qualitySelect.value) || 0];
    return { ...cardMedia, ...variant, variants };
  };
  const updateVariantDetails = () => {
    const selected = selectedMedia();
    sizeElement.textContent = formatBytes(selected.size);
  };
  const setVariants = (nextVariants, selectedUrl = "") => {
    variants = nextVariants;
    qualitySelect.replaceChildren();
    variants.forEach((variant, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = variant.label || `Option ${index + 1}`;
      qualitySelect.append(option);
      registerDownloadView(variant.url, setDownloadState);
    });
    qualityControl.classList.toggle("single-quality", variants.length === 1);
    const selectedIndex = variants.findIndex(
      (variant) => variant.url === selectedUrl,
    );
    qualitySelect.value = String(selectedIndex < 0 ? 0 : selectedIndex);
    updateVariantDetails();
  };
  function qualityOption(item) {
    const height = item.height || item.analysis?.height || 0;
    return {
      label: item.label || (height ? `${height}p` : "Best available"),
      height,
      size: item.size || 0,
      url: item.url,
      analysis: item.analysis,
    };
  }
  const toQualityOptions = (item) =>
    item.variants?.length
      ? item.variants.map(qualityOption)
      : [qualityOption(item)];
  const orderedQualityOptions = (items) =>
    [
      ...new Map(
        items.filter((item) => item.url).map((item) => [item.url, item]),
      ).values(),
    ].sort((left, right) => (right.height || 0) - (left.height || 0));
  const mergeDetectedMedia = (nextMedia) => {
    const selectedUrl = selectedMedia().url;
    let mergedVariants = orderedQualityOptions([
      ...variants,
      ...toQualityOptions(nextMedia),
    ]);
    if (currentPreferences.maxHeight) {
      const limited = mergedVariants.filter(
        (variant) =>
          !variant.height ||
          variant.height <= Number(currentPreferences.maxHeight),
      );
      if (limited.length) mergedVariants = limited;
    }
    cardMedia = {
      ...cardMedia,
      variants: mergedVariants,
      size: Math.max(cardMedia.size || 0, nextMedia.size || 0),
    };
    capturedMedia.set(card.dataset.mediaUrl, cardMedia);
    capturedMedia.set(nextMedia.url, cardMedia);
    setVariants(mergedVariants, selectedUrl);
  };
  card.mergeDetectedMedia = mergeDetectedMedia;
  setVariants(variants, media.url);
  qualitySelect.addEventListener("change", updateVariantDetails);
  card.classList.toggle("is-audio", isAudio);
  if (media.thumbnail) {
    thumbnail.addEventListener("load", () =>
      previewTile.classList.add("has-thumbnail"),
    );
    thumbnail.addEventListener("error", () => {
      thumbnail.removeAttribute("src");
      thumbnail.hidden = true;
      addVideoThumbnail();
    });
    thumbnail.src = media.thumbnail;
  } else {
    addVideoThumbnail();
  }

  function addVideoThumbnail() {
    if (isAudio) return;
    if (previewTile.querySelector(".media-thumbnail-video")) return;
    const videoThumbnail = document.createElement("video");
    videoThumbnail.className = "media-thumbnail media-thumbnail-video";
    videoThumbnail.muted = true;
    videoThumbnail.playsInline = true;
    videoThumbnail.preload = "metadata";
    videoThumbnail.src = media.url;
    videoThumbnail.addEventListener("loadeddata", () => {
      previewTile.classList.add("has-thumbnail", "has-video-thumbnail");
      if (videoThumbnail.duration > 0.2) videoThumbnail.currentTime = 0.15;
    });
    videoThumbnail.addEventListener("error", () => {
      videoThumbnail.remove();
      previewTile.classList.remove("has-thumbnail", "has-video-thumbnail");
    });
    previewTile.prepend(videoThumbnail);
  }
  fragment.querySelector(".media-type").textContent = media.extension || type;
  const pinMedia = element("button", "Pin", "quiet-button media-pin");
  pinMedia.addEventListener("click", () => {
    const pinned = card.classList.toggle("pinned");
    pinMedia.textContent = pinned ? "Unpin" : "Pin";
    if (pinned) resultsList.prepend(card);
  });
  fragment.querySelector(".media-actions").prepend(pinMedia);
  fragment.querySelector(".media-time").textContent = new Date(
    media.detectedAt,
  ).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  fragment.querySelector(".media-host").textContent =
    media.title || media.hostname;
  fragment.querySelector(".media-host").title = media.title || media.hostname;
  sizeElement.textContent = formatBytes(media.size);
  const analysis = media.analysis;
  fragment.querySelector(".media-source").textContent = analysis?.videoCodec
    ? `${analysis.videoCodec.toUpperCase()}${analysis.height ? ` · ${analysis.height}p` : ""}`
    : media.source || media.pageHost || "Direct source";
  previewTile.addEventListener("click", () => openPreview(selectedMedia()));
  downloadButton.addEventListener("click", () =>
    requestDownload(selectedMedia(), setDownloadState),
  );
  cancelDownloadButton.addEventListener("click", () =>
    window.mediaScout.cancelDownload(selectedMedia().url),
  );
  pauseDownloadButton.addEventListener("click", async () => {
    const result = await window.mediaScout.togglePauseDownload(
      selectedMedia().url,
    );
    if (!result.ok) {
      showToast(result.message);
      return;
    }
    pauseDownloadButton.textContent = result.paused ? "Resume" : "Pause";
  });
  updateVariantDetails();
  return card;
}

async function loadInitialPage() {
  const config = await window.mediaScout.getConfig();
  installedAppVersion = config.appVersion;
  document.querySelector("#headerVersion").textContent =
    `v${config.appVersion} · ${config.appChannel === "local" ? "LOCAL DEV" : "INSTALLED"}`;
  document.querySelector("#appVersion").textContent =
    `Version ${config.appVersion}`;
  extensionPath.textContent = config.extensionPath;
  guideExtensionPath.textContent = config.extensionPath;
  guideExtensionPath.title = config.extensionPath;
  downloadDirectoryElement.textContent = config.downloadDirectory;
  downloadDirectoryElement.title = config.downloadDirectory;
  updatePinState(config.alwaysOnTop);
  currentPreferences = config.preferences;
  downloadRightsConfirmed = config.downloadRightsConfirmed;
  for (const [key, input] of Object.entries(preferenceInputs)) {
    if (input.type === "checkbox")
      input.checked = Boolean(config.preferences[key]);
    else input.value = String(config.preferences[key] ?? 0);
  }
}

[...navButtons, ...tabButtons].forEach((button) => {
  button.addEventListener("click", () => selectView(button.dataset.view));
});

resultsList.addEventListener("change", updateSelectionBar);
batchUrls.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey) return;
  event.preventDefault();
  batchCaptureButton.click();
});

for (const [key, input] of Object.entries(preferenceInputs)) {
  input.addEventListener("change", async () => {
    const value =
      input.type === "checkbox"
        ? input.checked
        : ["authorizedDomains", "closeBehavior", "filenameTemplate"].includes(
              key,
            )
          ? input.value
          : Number(input.value);
    await window.mediaScout.updatePreferences({ [key]: value });
    showToast("Preference saved.");
  });
}

resetPairingButton.addEventListener("click", async () => {
  await window.mediaScout.resetPairing();
  showToast("Browsers disconnected. Click Connect in the extension.");
  await refreshConnectionStatus();
});

pauseAllDownloadsButton.addEventListener("click", async () => {
  const result = await window.mediaScout.pauseAllDownloads();
  showToast(`Paused ${result.paused} active download(s).`);
  await refreshDownloadQueue();
});

batchCaptureButton.addEventListener("click", async () => {
  const urls = batchUrls.value
    .split(/\s+/)
    .map((value) => value.trim())
    .filter(Boolean);
  if (!urls.length) return;
  batchCaptureButton.disabled = true;
  const result = await window.mediaScout.batchCapture(urls);
  batchCaptureButton.disabled = false;
  batchUrls.value = "";
  const added = result.results.reduce(
    (sum, item) => sum + (item.added || 0),
    0,
  );
  showToast(
    `Batch complete: ${added} media item${added === 1 ? "" : "s"} added.`,
  );
});

historySearch.addEventListener("input", renderHistory);
historyState.addEventListener("change", renderHistory);
historySort.addEventListener("change", renderHistory);
clearHistoryButton.addEventListener("click", async () => {
  await window.mediaScout.clearHistory();
  await refreshHistory();
});
exportDiagnosticsButton.addEventListener("click", async () => {
  const result = await window.mediaScout.exportDiagnostics();
  if (result.ok) showToast("Diagnostic report exported.");
});
checkForUpdatesButton.addEventListener("click", async () => {
  const result = await window.mediaScout.checkForUpdates();
  if (!result.ok) showToast(result.message);
});
downloadUpdateButton.addEventListener("click", () =>
  window.mediaScout.downloadUpdate(),
);
installUpdateButton.addEventListener("click", () =>
  window.mediaScout.installUpdate(),
);
function showUpdateButton(status) {
  if (status.version) updateVersion = status.version;
  if (status.state === "available") {
    updateButton.textContent = `Update to v${updateVersion}`;
    updateButton.disabled = false;
    updateButton.hidden = false;
  } else if (status.state === "downloading") {
    updateButton.textContent = `Updating… ${status.percent}%`;
    updateButton.disabled = true;
    updateButton.hidden = false;
  } else if (status.state === "ready") {
    updateButton.textContent = "Restart to update";
    updateButton.disabled = false;
    updateButton.hidden = false;
    // One click was enough if it was made here.
    if (updateRequested) window.mediaScout.installUpdate();
    updateRequested = false;
  } else if (status.state === "error" && updateRequested) {
    updateRequested = false;
    updateButton.textContent = "Retry update";
    updateButton.disabled = false;
    showToast("The update could not be downloaded.");
  } else if (status.state === "current") {
    updateButton.hidden = true;
  }
}

updateButton.addEventListener("click", async () => {
  if (updateButton.textContent === "Restart to update") {
    await window.mediaScout.installUpdate();
    return;
  }
  updateRequested = true;
  updateButton.disabled = true;
  updateButton.textContent = "Updating…";
  await window.mediaScout.downloadUpdate().catch(() => {});
});

window.mediaScout.onUpdateStatus((status) => {
  showUpdateButton(status);
  const latestVersion = status.version ? `v${status.version}` : "";
  const statusMessages = {
    checking: "Checking GitHub Releases for updates…",
    available: `Update ${latestVersion} is available.`,
    current:
      status.version && installedAppVersion
        ? compareVersions(status.version, installedAppVersion) < 0
          ? `Latest published release is ${latestVersion}; installed version is v${installedAppVersion}.`
          : `You're up to date (${latestVersion}).`
        : "No newer release is available.",
    downloading: `Downloading update: ${status.percent}%`,
    ready: `Update ${latestVersion} is ready. Restart to install.`,
    error:
      status.message ||
      "Update check failed. See the diagnostic log for details.",
  };
  updateStatusElement.textContent =
    statusMessages[status.state] || `Update status: ${status.state}`;
  downloadUpdateButton.hidden = status.state !== "available";
  installUpdateButton.hidden = status.state !== "ready";
});
window.mediaScout.onNotice(({ message }) => showToast(message));
clearPrivateDataButton.addEventListener("click", async () => {
  await window.mediaScout.clearPrivateData();
  resetCaptureShelf();
  showToast("Local private data cleared.");
});
acceptClipboardButton.addEventListener("click", async () => {
  if (clipboardInbox.length) {
    await window.mediaScout.batchCapture(clipboardInbox.splice(0));
  } else if (suggestedClipboardUrl) {
    await window.mediaScout.resolvePage(suggestedClipboardUrl);
  }
  clipboardSuggestion.hidden = true;
});
dismissClipboardButton.addEventListener("click", () => {
  clipboardSuggestion.hidden = true;
});
window.mediaScout.onClipboardSuggestion(({ url }) => {
  suggestedClipboardUrl = url;
  if (!clipboardInbox.includes(url)) clipboardInbox.push(url);
  clipboardSuggestionText.textContent = `${clipboardInbox.length} supported URL${clipboardInbox.length === 1 ? "" : "s"} waiting in the clipboard inbox`;
  clipboardSuggestion.hidden = false;
});

browseDownloadDirectoryButton.addEventListener("click", async () => {
  const result = await window.mediaScout.chooseDownloadDirectory();
  if (!result.ok) return;
  downloadDirectoryElement.textContent = result.downloadDirectory;
  downloadDirectoryElement.title = result.downloadDirectory;
  showToast("Download location updated.");
});

copyExtensionPathButton.addEventListener("click", async () => {
  await window.mediaScout.copyExtensionPath();
  showToast("Extension folder path copied.");
});

showExtensionFolderButton.addEventListener("click", async () => {
  const result = await window.mediaScout.showExtensionFolder();
  if (!result.ok) showToast(result.message);
});

returnToCaptureButton.addEventListener("click", () => selectView("browser"));

pinButton.addEventListener("click", async () => {
  const result = await window.mediaScout.toggleAlwaysOnTop();
  if (!result.ok) return;
  updatePinState(result.alwaysOnTop);
  showToast(result.alwaysOnTop ? "Pinned on top" : "Pin disabled");
});

minimizeWindowButton.addEventListener("click", () =>
  window.mediaScout.minimizeWindow(),
);
maximizeWindowButton.addEventListener("click", async () => {
  const result = await window.mediaScout.toggleMaximizeWindow();
  maximizeWindowButton.classList.toggle("restore", result.maximized);
  maximizeWindowButton.title = result.maximized ? "Restore" : "Maximize";
  maximizeWindowButton.setAttribute("aria-label", maximizeWindowButton.title);
});
closeWindowButton.addEventListener("click", () =>
  window.mediaScout.closeWindow(),
);

videoPreview.addEventListener("error", () => {
  if (activePreview && !activePreview.mime.startsWith("audio/")) {
    videoPreview.style.display = "none";
    previewError.classList.remove("loading");
    previewError.textContent =
      "This source cannot be previewed directly, but it may still be saved.";
    previewError.style.display = "grid";
  }
});
videoPreview.addEventListener("canplay", () => {
  previewError.classList.remove("loading");
  previewError.style.display = "none";
});
videoPreview.addEventListener("playing", () => {
  clearTimeout(previewCodecTimer);
  previewFrameDecoded = false;
  if (activePreview?.analysis?.audioUrl) {
    audioPreview.currentTime = videoPreview.currentTime;
    audioPreview.playbackRate = videoPreview.playbackRate;
    audioPreview.volume = videoPreview.volume;
    audioPreview.muted = videoPreview.muted;
    audioPreview.play().catch(() => {});
  }
  if (typeof videoPreview.requestVideoFrameCallback === "function") {
    videoPreview.requestVideoFrameCallback(() => {
      previewFrameDecoded = true;
    });
  } else {
    previewFrameDecoded = videoPreview.videoWidth > 0;
  }
  previewCodecTimer = setTimeout(() => {
    if (
      activePreview &&
      /douyin\.com$/i.test(activePreview.pageHost || "") &&
      (videoPreview.videoWidth === 0 || !previewFrameDecoded) &&
      !previewCompatibilityAttempted
    ) {
      previewCompatibilityAttempted = true;
      videoPreview.pause();
      videoPreview.style.display = "none";
      previewError.textContent = "Loading preview…";
      previewError.style.display = "grid";
      previewError.classList.add("loading");
      window.mediaScout
        .prepareCompatiblePreview(
          activePreview.url,
          activePreview.analysis?.audioUrl,
        )
        .then((result) => {
          if (!activePreview) return;
          previewError.classList.remove("loading");
          if (!result.ok) {
            previewError.textContent =
              "Preview unavailable. You can still save the media.";
            return;
          }
          videoPreview.style.display = "block";
          videoPreview.src = result.url;
          videoPreview.load();
          videoPreview.play().catch(() => {});
        });
    }
  }, 1400);
});

videoPreview.addEventListener("pause", () => audioPreview.pause());
videoPreview.addEventListener("seeking", () => {
  if (activePreview?.analysis?.audioUrl) {
    audioPreview.currentTime = videoPreview.currentTime;
  }
});
videoPreview.addEventListener("ratechange", () => {
  audioPreview.playbackRate = videoPreview.playbackRate;
});
videoPreview.addEventListener("volumechange", () => {
  audioPreview.volume = videoPreview.volume;
  audioPreview.muted = videoPreview.muted;
});
audioPreview.addEventListener("error", () => {
  if (activePreview && activePreview.mime.startsWith("audio/")) {
    audioPreviewWrap.style.display = "none";
    previewError.classList.remove("loading");
    previewError.textContent =
      "This source cannot be previewed directly, but it may still be saved.";
    previewError.style.display = "grid";
  }
});
audioPreview.addEventListener("canplay", () => {
  previewError.classList.remove("loading");
  previewError.style.display = "none";
});
closePreviewButton.addEventListener("click", closePreview);
previewDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closePreview();
});
previewDialog.addEventListener("click", (event) => {
  if (event.target === previewDialog) closePreview();
});
previewDownloadButton.addEventListener("click", async () => {
  if (!activePreview) return;
  await requestDownload(activePreview);
});

cancelRightsButton.addEventListener("click", () => {
  pendingRightsDownload?.setDownloadState({ mode: "idle" });
  pendingRightsDownload = null;
  rightsDialog.close();
});

rightsDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  cancelRightsButton.click();
});

confirmRightsButton.addEventListener("click", async () => {
  if (!pendingRightsDownload) return;
  confirmRightsButton.disabled = true;
  await window.mediaScout.confirmDownloadRights();
  downloadRightsConfirmed = true;
  const pending = pendingRightsDownload;
  pendingRightsDownload = null;
  rightsDialog.close();
  confirmRightsButton.disabled = false;
  await requestDownload(pending.media, pending.setDownloadState);
});

function resetCaptureShelf() {
  resultsList.replaceChildren();
  count = 0;
  totalKnownSize = 0;
  capturedMedia.clear();
  capturedInstagramPosts.clear();
  downloadViews.clear();
  updateCount();
}

clearButton.addEventListener("click", async () => {
  resetCaptureShelf();
  await window.mediaScout.clearMedia();
});

forceRefreshButton.addEventListener("click", async () => {
  forceRefreshButton.disabled = true;
  const result = await window.mediaScout.forceRefresh();
  if (result.ok) {
    showToast("Refreshing the active browser tab…");
    setTimeout(() => {
      forceRefreshButton.disabled = false;
    }, 1_500);
    return;
  }
  forceRefreshButton.disabled = false;
  showToast(result.message);
});

window.mediaScout.onDetected((media) => {
  const postKey = instagramPostKey(media);
  const existingCard = postKey && capturedInstagramPosts.get(postKey);
  if (existingCard) {
    existingCard.mergeDetectedMedia(media);
    return;
  }
  capturedMedia.set(media.url, media);
  const card = createMediaCard(media);
  resultsList.prepend(card);
  if (postKey) {
    card.dataset.instagramPostKey = postKey;
    capturedInstagramPosts.set(postKey, card);
  }
  count += 1;
  totalKnownSize += media.size || 0;
  updateCount();
});

selectAllMediaButton.addEventListener("click", () => {
  const checkboxes = [...resultsList.querySelectorAll(".media-selection")];
  const shouldSelect = checkboxes.some((checkbox) => !checkbox.checked);
  checkboxes.forEach((checkbox) => {
    checkbox.checked = shouldSelect;
  });
  updateSelectionBar();
});

saveSelectedMediaButton.addEventListener("click", async () => {
  const selected = [
    ...resultsList.querySelectorAll(".media-selection:checked"),
  ].map((checkbox) =>
    capturedMedia.get(checkbox.closest(".media-card").dataset.mediaUrl),
  );
  if (!selected.length) return showToast("Select at least one captured item.");
  if (!downloadRightsConfirmed) {
    showToast("Save one item first to confirm download rights.");
    return;
  }
  for (const media of selected) await requestDownload(media);
  showToast(`Queued ${selected.length} selected item(s).`);
});

dismissSelectedMediaButton.addEventListener("click", () => {
  const selected = [
    ...resultsList.querySelectorAll(".media-selection:checked"),
  ];
  for (const checkbox of selected) {
    const card = checkbox.closest(".media-card");
    const media = capturedMedia.get(card.dataset.mediaUrl);
    capturedMedia.delete(card.dataset.mediaUrl);
    for (const variant of media?.variants || []) {
      capturedMedia.delete(variant.url);
    }
    if (
      card.dataset.instagramPostKey &&
      capturedInstagramPosts.get(card.dataset.instagramPostKey) === card
    ) {
      capturedInstagramPosts.delete(card.dataset.instagramPostKey);
    }
    count -= 1;
    totalKnownSize -= media?.size || 0;
    card.remove();
  }
  updateCount();
});

exportSelectedMediaButton.addEventListener("click", async () => {
  const selected = [...resultsList.querySelectorAll(".media-selection:checked")]
    .map((checkbox) =>
      capturedMedia.get(checkbox.closest(".media-card").dataset.mediaUrl),
    )
    .filter(Boolean);
  if (!selected.length) return showToast("Select media to export.");
  const result = await window.mediaScout.exportMediaMetadata(selected);
  if (result.ok) showToast("Capture metadata exported.");
});

function refreshQueueIfVisible() {
  if (document.querySelector("#libraryView.active")) refreshDownloadQueue();
}

window.mediaScout.onDownloadStarted((download) => {
  refreshQueueIfVisible();
  updateDownloadViews(download.url, { mode: "downloading", percent: 0 });
  showToast(`Downloading ${download.filename}…`);
});
window.mediaScout.onDownloadQueued((download) => {
  updateDownloadViews(download.url, { mode: "queued", percent: 0 });
});
window.mediaScout.onDownloadProgress((download) => {
  const percent =
    download.percent ??
    (download.totalBytes
      ? (download.receivedBytes / download.totalBytes) * 100
      : 0);
  let detail = "";
  if (download.phase) {
    detail = download.phase;
  } else if (download.speed || download.eta) {
    detail = [download.speed, download.eta && `ETA ${download.eta}`]
      .filter(Boolean)
      .join(" · ");
  } else if (download.receivedBytes) {
    const now = Date.now();
    const previous = progressSamples.get(download.url);
    if (previous && now > previous.at) {
      const bytesPerSecond =
        ((download.receivedBytes - previous.bytes) * 1000) /
        (now - previous.at);
      const etaSeconds =
        bytesPerSecond > 0 && download.totalBytes
          ? Math.round(
              (download.totalBytes - download.receivedBytes) / bytesPerSecond,
            )
          : 0;
      detail = `${formatBytes(bytesPerSecond)}/s${etaSeconds ? ` · ETA ${etaSeconds}s` : ""}`;
    }
    progressSamples.set(download.url, {
      at: now,
      bytes: download.receivedBytes,
    });
  }
  updateDownloadViews(download.url, { detail, mode: "downloading", percent });
});
window.mediaScout.onDownloadFinished((download) => {
  if (document.querySelector("#libraryView.active")) refreshHistory();
  setTimeout(refreshQueueIfVisible, 200);
  const modes = { cancelled: "idle", completed: "saved" };
  updateDownloadViews(download.url, {
    mode: modes[download.state] || "error",
    percent: download.state === "completed" ? 100 : 0,
  });
  showToast(
    download.state === "completed"
      ? `Saved ${download.filename}`
      : `Download ${download.state}.`,
  );
});

updateCount();
loadInitialPage();
refreshConnectionStatus();
setInterval(refreshConnectionStatus, 2_000);

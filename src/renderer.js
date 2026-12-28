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
const updateYtDlpButton = document.querySelector("#updateYtDlp");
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
const cancelAllDownloadsButton = document.querySelector("#cancelAllDownloads");
const pauseAllDownloadsButton = document.querySelector("#pauseAllDownloads");
const preferenceInputs = {
  audioOnly: document.querySelector("#audioOnly"),
  authorizedDomains: document.querySelector("#authorizedDomains"),
  autoUpdateYtDlp: document.querySelector("#autoUpdateYtDlp"),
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
let pendingRights = null;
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
// Shows the progress of the downloads listed in the library, by URL.
const queueProgress = new Map();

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

function showToast(message, duration = 2200) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add("visible");
  toastTimer = setTimeout(() => toast.classList.remove("visible"), duration);
}

function registerDownloadView(url, update) {
  if (!downloadViews.has(url)) downloadViews.set(url, new Set());
  downloadViews.get(url).add(update);
}

function updateDownloadViews(url, state) {
  for (const update of downloadViews.get(url) || []) update(state);
}

// Runs an action that needs the rights confirmation, asking for it if needed.
async function withRights(action, onDeclined = () => {}) {
  const result = await action();
  if (!result.needsPermission) return result;
  return new Promise((resolve) => {
    pendingRights = {
      confirm: () => resolve(action()),
      decline: () => {
        onDeclined();
        resolve(null);
      },
    };
    rightsDialog.showModal();
  });
}

const defaultSubtitle = (tracks = []) => {
  const withUrl = tracks.filter((track) => track.url);
  return (
    withUrl.find((track) => track.default) ||
    withUrl.find(
      (track) =>
        /^English\b/i.test(track.language || "") &&
        !/Forced/i.test(track.language || ""),
    ) ||
    withUrl[0]
  );
};

// The URL that the app reports this download's progress under.
function downloadKey({ audioOnly, url }) {
  if (!audioOnly) return url;
  const key = new URL(url);
  key.hash = "audio";
  return key.href;
}

async function requestDownload(media, setDownloadState = () => {}) {
  if (
    currentPreferences.maxFileSizeMb &&
    !media.audioOnly &&
    media.size > Number(currentPreferences.maxFileSizeMb) * 1024 * 1024
  ) {
    showToast("This file exceeds your configured size limit.");
    return;
  }
  setDownloadState({ mode: "preparing" });
  const { subtitle } = media;
  const result = await withRights(
    () =>
      window.mediaScout.downloadMedia({
        audioOnly: media.audioOnly,
        audioUrl: media.analysis?.audioUrl,
        height: media.height,
        pageUrl: media.pageUrl,
        subtitle: subtitle?.code && {
          auto: subtitle.auto,
          code: subtitle.code,
        },
        subtitleUrl: subtitle?.url,
        title: media.title,
        url: media.url,
      }),
    () => setDownloadState({ mode: "idle" }),
  );
  if (result && !result.ok) {
    setDownloadState({ detail: result.message, mode: "error" });
  }
}

// Reports how a capture went, and opens any playlists for the user to pick from.
async function showCaptureResults(results) {
  const added = results.reduce((sum, item) => sum + (item.added || 0), 0);
  const failed = results.filter((item) => !item.ok);
  const playlists = results.filter((item) => item.playlist);
  if (failed.length) {
    const reason = failed[0].reason || "The page could not be read.";
    showToast(
      results.length === 1
        ? reason
        : `${added} added, ${failed.length} failed: ${reason}`,
      6_000,
    );
  } else if (added) {
    showToast(`${added} media item${added === 1 ? "" : "s"} added.`);
  } else if (!playlists.length) {
    showToast("Already on your shelf.");
  }
  for (const { playlist } of playlists) await savePlaylist(playlist);
}

async function savePlaylist(playlist) {
  const picked = await window.pickFromPlaylist(playlist, {
    audioOnly: currentPreferences.audioOnly,
    sizeLimited: Boolean(currentPreferences.maxFileSizeMb),
  });
  if (!picked) return;
  const result = await withRights(() =>
    window.mediaScout.downloadPlaylist(picked),
  );
  if (!result?.ok) return;
  await selectView("library");
  showToast(
    result.added
      ? `${result.added} video${result.added === 1 ? "" : "s"} added to the queue.`
      : "Those videos are already being downloaded.",
  );
}

async function captureUrls(urls) {
  const { results } = await window.mediaScout.batchCapture(urls);
  await showCaptureResults(results);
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
  const message = status.extensionOutdated
    ? "Extension out of date"
    : status.connected
      ? `Companion connected · ${status.appChannel === "local" ? "Local dev" : "Installed"}${status.manifestVersion ? ` · v${status.manifestVersion}` : ""}`
      : status.bridgeOnline
        ? "Extension not connected"
        : "Companion bridge offline";
  connectionStatus.classList.toggle("connected", status.connected);
  connectionStatus.classList.toggle("outdated", status.extensionOutdated);
  connectionStatusText.textContent = message;
  const howToUpdate =
    `Your browser is running ${status.extensionVersion ? `v${status.extensionVersion}` : "an older version"} ` +
    `of the extension, and this app comes with v${status.manifestVersion}. Open your browser's ` +
    "extensions page and click Reload on Media Scout Companion. If this stays, load it again " +
    "from the folder below.";
  companionHealth.textContent = !status.extensionAvailable
    ? "The packaged companion is missing. Reinstall Media Scout."
    : status.extensionOutdated
      ? howToUpdate
      : message;
  connectionStatus.title = status.extensionOutdated ? howToUpdate : "";
}

async function refreshDownloadQueue() {
  const queue = await window.mediaScout.getDownloadQueue();
  const jobs = [...queue.active, ...queue.queued];
  downloadQueueList.replaceChildren();
  queueProgress.clear();
  pauseAllDownloadsButton.hidden = !queue.active.length;
  cancelAllDownloadsButton.hidden = !jobs.length;
  jobs.forEach((job) => {
    const card = element("article", "", "history-card");
    const details = element("div");
    details.append(
      element("strong", job.title || new URL(job.url).hostname),
      element("small", job.state === "active" ? "Downloading" : "Queued"),
    );
    card.append(details);
    const actions = element("div", "", "history-actions");
    const cancel = element("button", "Cancel", "quiet-button");
    cancel.addEventListener("click", () =>
      window.mediaScout.cancelDownload(job.url),
    );
    if (job.state === "active") {
      queueProgress.set(job.url, details.lastChild);
    } else {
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
    }
    actions.append(cancel);
    card.append(actions);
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
    if (entry.state === "interrupted" && entry.reason) {
      card.append(element("span", entry.reason, "failure-reason"));
    }
    if (entry.request) {
      const again = element("button", "Try again", "primary-button");
      again.addEventListener("click", async () => {
        again.disabled = true;
        const result = await window.mediaScout.retryDownload(entry.id);
        if (!result.ok) showToast(result.message || "This can't be retried.");
        await refreshDownloadQueue();
      });
      card.append(again);
    }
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
        await selectView("browser");
        await captureUrls([entry.pageUrl]);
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
  const subtitle = media.subtitle || defaultSubtitle(media.subtitles);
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
  const subtitleSelect = fragment.querySelector(".subtitle-select");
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
  const subtitleTracks = isAudio ? [] : media.subtitles || [];
  let busy = false;
  let qualityPicked = false;
  const setDownloadState = ({
    detail = "",
    mode = "idle",
    percent = 0,
  } = {}) => {
    card.dataset.downloadState = mode;
    downloadButton.disabled = ["preparing", "downloading"].includes(mode);
    // Cancel and Pause act on the selected quality, so it has to stay.
    busy = ["queued", "preparing", "downloading"].includes(mode);
    qualitySelect.disabled = busy;
    subtitleSelect.disabled = busy || qualitySelect.value === "audio";
    cancelDownloadButton.hidden = !busy;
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
      downloadLabel.textContent = "Try again";
      downloadStatusLabel.textContent = detail || "Download failed";
      downloadStatusLabel.title = downloadStatusLabel.textContent;
    } else {
      downloadLabel.textContent = "Save";
      downloadStatusLabel.textContent = "";
      downloadPercent.textContent = "";
      downloadFill.style.width = "0%";
    }
  };
  // The one the resolver chose, unless the preferences rule it out.
  const defaultQuality = () => {
    if (currentPreferences.audioOnly && !isAudio) return "audio";
    const chosen = variants.findIndex((variant) => variant.url === media.url);
    const limit = Number(currentPreferences.maxHeight) || Infinity;
    const fits = (variant) => (variant?.height || 0) <= limit;
    if (chosen >= 0 && fits(variants[chosen])) return String(chosen);
    return String(Math.max(variants.findIndex(fits), 0));
  };
  const selectedMedia = () => {
    const audioOnly = qualitySelect.value === "audio";
    const variant =
      variants[Number(audioOnly ? defaultVideo() : qualitySelect.value) || 0];
    return {
      ...cardMedia,
      ...variant,
      analysis: cardMedia.analysis && {
        ...cardMedia.analysis,
        ...variant.analysis,
      },
      audioOnly,
      subtitle: audioOnly ? null : subtitleTracks[subtitleSelect.value],
      variants,
    };
  };
  const defaultVideo = () =>
    Math.max(
      variants.findIndex((variant) => variant.url === media.url),
      0,
    );
  const updateVariantDetails = () => {
    const selected = selectedMedia();
    sizeElement.textContent = selected.audioOnly
      ? "MP3"
      : formatBytes(selected.size);
    subtitleSelect.disabled = selected.audioOnly;
    if (selected.analysis?.videoCodec) showCodec(selected.analysis);
  };
  const sourceElement = fragment.querySelector(".media-source");
  function showCodec({ height, videoCodec }) {
    sourceElement.textContent = `${videoCodec.split(".")[0].toUpperCase()}${height ? ` · ${height}p` : ""}`;
  }
  const setVariants = (nextVariants, selected = "") => {
    variants = nextVariants;
    qualitySelect.replaceChildren();
    variants.forEach((variant, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = variant.label || `Option ${index + 1}`;
      qualitySelect.append(option);
      registerDownloadView(variant.url, setDownloadState);
      if (!isAudio) {
        registerDownloadView(
          downloadKey({ audioOnly: true, url: variant.url }),
          setDownloadState,
        );
      }
    });
    if (!isAudio) {
      const option = document.createElement("option");
      option.value = "audio";
      option.textContent = "Audio only (MP3)";
      qualitySelect.append(option);
    }
    qualityControl.classList.toggle(
      "single-quality",
      qualitySelect.options.length === 1,
    );
    const kept = variants.findIndex((variant) => variant.url === selected);
    qualitySelect.value =
      selected === "audio"
        ? "audio"
        : qualityPicked && kept >= 0
          ? String(kept)
          : defaultQuality();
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
    const selected =
      qualitySelect.value === "audio" ? "audio" : selectedMedia().url;
    const mergedVariants = orderedQualityOptions([
      ...variants,
      ...toQualityOptions(nextMedia),
    ]);
    cardMedia = {
      ...cardMedia,
      variants: mergedVariants,
      size: Math.max(cardMedia.size || 0, nextMedia.size || 0),
    };
    capturedMedia.set(card.dataset.mediaUrl, cardMedia);
    capturedMedia.set(nextMedia.url, cardMedia);
    setVariants(mergedVariants, qualityPicked ? selected : "");
  };
  card.mergeDetectedMedia = mergeDetectedMedia;
  card.selectedMedia = selectedMedia;
  card.setDownloadState = setDownloadState;
  // Follows a changed preference, unless a quality was picked for this one.
  card.applyPreferences = () => {
    if (!qualityPicked && !busy) setVariants(variants);
  };
  if (subtitleTracks.length) {
    subtitleSelect.hidden = false;
    subtitleSelect.append(new Option("No subtitles", ""));
    subtitleTracks.forEach((track, index) =>
      subtitleSelect.append(
        new Option(track.language || `Subtitles ${index + 1}`, String(index)),
      ),
    );
    const index = subtitleTracks.indexOf(defaultSubtitle(subtitleTracks));
    subtitleSelect.value = index < 0 ? "" : String(index);
  }
  setVariants(variants);
  qualitySelect.addEventListener("change", () => {
    qualityPicked = true;
    updateVariantDetails();
  });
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
  if (!media.analysis?.videoCodec) {
    sourceElement.textContent =
      media.source || media.pageHost || "Direct source";
  }
  previewTile.addEventListener("click", () => openPreview(selectedMedia()));
  downloadButton.addEventListener("click", () =>
    requestDownload(selectedMedia(), setDownloadState),
  );
  cancelDownloadButton.addEventListener("click", () =>
    window.mediaScout.cancelDownload(downloadKey(selectedMedia())),
  );
  pauseDownloadButton.addEventListener("click", async () => {
    const result = await window.mediaScout.togglePauseDownload(
      downloadKey(selectedMedia()),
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
    const result = await window.mediaScout.updatePreferences({ [key]: value });
    currentPreferences = result.preferences;
    for (const card of resultsList.children) card.applyPreferences();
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
  batchCaptureButton.textContent = "Adding…";
  batchUrls.value = "";
  try {
    await captureUrls(urls);
  } finally {
    batchCaptureButton.disabled = false;
    batchCaptureButton.textContent = "Add";
  }
});

function droppedUrls(transfer) {
  const text = ["text/uri-list", "text/plain"]
    .map((type) => transfer.getData(type))
    .join("\n");
  return [...new Set(text.match(/https?:\/\/[^\s<>"]+/gi) || [])];
}

let dropTimer;
document.addEventListener("dragover", (event) => {
  event.preventDefault();
  const types = event.dataTransfer.types;
  const isLink =
    types.includes("text/uri-list") || types.includes("text/plain");
  event.dataTransfer.dropEffect = isLink ? "copy" : "none";
  document.body.classList.toggle("dropping", isLink);
  // Fires all the time during a drag, but nothing reliable says that it left.
  clearTimeout(dropTimer);
  dropTimer = setTimeout(() => document.body.classList.remove("dropping"), 300);
});
document.addEventListener("drop", async (event) => {
  event.preventDefault();
  document.body.classList.remove("dropping");
  const urls = droppedUrls(event.dataTransfer);
  if (!urls.length) {
    showToast("Drop a web link to capture it.");
    return;
  }
  await selectView("browser");
  showToast(`Looking up ${urls.length} link${urls.length === 1 ? "" : "s"}…`);
  await captureUrls(urls);
});

cancelAllDownloadsButton.addEventListener("click", async () => {
  await window.mediaScout.cancelAllDownloads();
  await refreshDownloadQueue();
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
updateYtDlpButton.addEventListener("click", async () => {
  updateYtDlpButton.disabled = true;
  showToast("Checking for a newer video extractor…");
  const result = await window.mediaScout.updateYtDlp();
  updateYtDlpButton.disabled = false;
  showToast(
    !result.ok
      ? "The video extractor could not be updated."
      : result.updated
        ? `Video extractor updated to ${result.version}.`
        : `Video extractor ${result.version} is up to date.`,
  );
  await refreshDiagnostics();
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
  clipboardSuggestion.hidden = true;
  await captureUrls(
    clipboardInbox.length ? clipboardInbox.splice(0) : [suggestedClipboardUrl],
  );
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
  rightsDialog.close();
  pendingRights?.decline();
  pendingRights = null;
});

rightsDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  cancelRightsButton.click();
});

confirmRightsButton.addEventListener("click", async () => {
  if (!pendingRights) return;
  confirmRightsButton.disabled = true;
  await window.mediaScout.confirmDownloadRights();
  downloadRightsConfirmed = true;
  rightsDialog.close();
  confirmRightsButton.disabled = false;
  const { confirm } = pendingRights;
  pendingRights = null;
  confirm();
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
  ].map((checkbox) => checkbox.closest(".media-card"));
  if (!selected.length) return showToast("Select at least one captured item.");
  if (!downloadRightsConfirmed) {
    showToast("Save one item first to confirm download rights.");
    return;
  }
  for (const card of selected) {
    await requestDownload(card.selectedMedia(), card.setDownloadState);
  }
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
  const status = queueProgress.get(download.url);
  if (status) {
    status.textContent = [
      "Downloading",
      percent && `${Math.round(percent)}%`,
      detail,
    ]
      .filter(Boolean)
      .join(" · ");
  }
});
window.mediaScout.onDownloadFinished((download) => {
  if (document.querySelector("#libraryView.active")) refreshHistory();
  setTimeout(refreshQueueIfVisible, 200);
  const modes = { cancelled: "idle", completed: "saved" };
  updateDownloadViews(download.url, {
    detail: download.reason,
    mode: modes[download.state] || "error",
    percent: download.state === "completed" ? 100 : 0,
  });
  showToast(
    download.state === "completed"
      ? `Saved ${download.filename}`
      : download.state === "cancelled"
        ? "Download cancelled."
        : download.reason || "Download failed.",
    download.reason ? 5_000 : undefined,
  );
});

updateCount();
loadInitialPage();
refreshConnectionStatus();
setInterval(refreshConnectionStatus, 2_000);

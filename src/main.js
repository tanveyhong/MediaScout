"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { unpackedBinaryPath } = require("./binary-path");
const ffmpegPath = unpackedBinaryPath(require("ffmpeg-static"));
const {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  powerMonitor,
  safeStorage,
  session,
  shell,
  Tray,
} = require("electron");
const { AppData } = require("./app-data");
const { cancelChild, ChildProcesses } = require("./child-tree");
const { BatteryPause, resumeWhenInterrupted } = require("./download-item");
const { DownloadQueue } = require("./download-queue");
const { createDownloadRunner } = require("./download-runner");
const { createDownloader } = require("./downloader");
const { mapLimit } = require("./concurrency");
const { directFailureReason, failureReason } = require("./failure-reason");
const { linksOf, withFreshLinks } = require("./fresh-links");
const { listPlaylist, normalizePlaylistUrl } = require("./playlists");
const { compareVersions } = require("./versions");
const { availablePath } = require("./filenames");
const { createMediaSource } = require("./media-source");
const { createPreviews } = require("./previews");
const { takeScreenshotIfAsked } = require("./screenshot-mode");
const { isWorkingFile, removeWorkingFilesNow } = require("./working-files");
const { BUNDLED_YT_DLP_PATH } = require("./yt-dlp");
const { YtDlpUpdater } = require("./yt-dlp-updater");
const { configureUpdates } = require("./update-service");
const { classifyMedia, displayMime, parseHttpUrl } = require("./policy");
const { refererFor, USER_AGENT } = require("./media-headers");
const { normalizePublicPage, resolvePublicPage } = require("./page-resolver");
const { DEFAULT_BRIDGE_PORT, startCaptureBridge } = require("./capture-bridge");

const MEDIA_PARTITION = "persist:media-scout";
const DEFAULT_START_URL = "https://archive.org/";
const APP_ID = "com.independent.mediascout";
const APP_NAME = "Media Scout";
const APP_CHANNEL = app.isPackaged ? "installed" : "local";
const BRIDGE_PORT = app.isPackaged
  ? DEFAULT_BRIDGE_PORT
  : DEFAULT_BRIDGE_PORT + 1;
const APP_ICON_PATH = path.resolve(
  __dirname,
  "..",
  "assets",
  process.platform === "win32" ? "media-scout.ico" : "media-scout-logo.png",
);
let pairingCode = "";
let encryptedPairingCode = "";
const companionTokens = new Set();
let mainWindow;
let tray;
let captureBridge;
let captureBridgeRetryTimer;
let appClosing = false;
let downloadDirectory = "";
let alwaysOnTop = false;
let downloadRightsConfirmed = false;
let appData;
let clipboardTimer;
let updater;
let lastClipboardText = "";
const DEFAULT_PREFERENCES = Object.freeze({
  audioOnly: false,
  authorizedDomains: "",
  autoUpdateYtDlp: true,
  clipboardMonitoring: false,
  closeBehavior: "quit",
  concurrentDownloads: 2,
  filenameTemplate: "{title}",
  maxHeight: 0,
  maxFileSizeMb: 0,
  nativeNotifications: true,
  openAtLogin: false,
  pauseOnBattery: false,
  preferH264: true,
  speedLimitKbps: 0,
});
let preferences = { ...DEFAULT_PREFERENCES };
let lastResolverError = "";
const recoverableFiles = [];
const completedDownloadPaths = new Set();
const children = new ChildProcesses((details) => {
  console.error("[media-scout] child process failed", details);
  appData?.log("error", "child-process-failed", details);
});
const activeDownloadHandles = new Map();
const batteryPause = new BatteryPause();
const pendingDownloadResolvers = new Map();
let runningOnBattery = false;
const pendingDownloadMetadata = new Map();
const detectedUrls = new Set();
const detectedKeys = new Set();
const detectedHlsUrls = new Set();
const mediaReferers = new Map();
let downloadQueue;
let ytDlpUpdater;
let ytDlpTimer;
const mediaSource = createMediaSource({
  getBridge: () => captureBridge,
  getPreferences: () => preferences,
});
const downloader = createDownloader({
  ffmpegPath,
  getDirectory: () => downloadDirectory,
  getPreferences: () => preferences,
  handles: activeDownloadHandles,
  log: (...args) => appData?.log(...args),
  mediaSource,
  send,
  spawnChild: (...args) => children.spawn(...args),
});
const runDownload = createDownloadRunner({
  attempt: attemptDownload,
  handles: activeDownloadHandles,
  isClosing: () => appClosing,
  onFinished: finishDownload,
  refresh: (descriptor) =>
    withFreshLinks(descriptor, (pageUrl, maxHeight) =>
      resolvePage(pageUrl, maxHeight ? { maxHeight } : {}),
    ),
  send,
});
let previews;

// Tests pass their own profile folder.
if (!app.isPackaged && !app.commandLine.hasSwitch("user-data-dir")) {
  app.setPath(
    "userData",
    path.join(app.getPath("appData"), `${APP_NAME} Local`),
  );
}
app.setName(app.isPackaged ? APP_NAME : `${APP_NAME} Local`);
app.setAppUserModelId(app.isPackaged ? APP_ID : `${APP_ID}.local`);

// A second copy would run the same saved queue. Opening the app again shows the
// first one instead. exit() skips before-quit, which would save an empty queue.
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) app.exit(0);
app.on("second-instance", () => {
  if (app.isReady()) showMainWindow();
});

function loadAppIcon() {
  const icon = nativeImage.createFromPath(APP_ICON_PATH);
  if (!icon.isEmpty()) return icon;
  return nativeImage.createFromPath(
    path.resolve(__dirname, "..", "assets", "media-scout.ico"),
  );
}

function settingsPath() {
  return path.join(app.getPath("userData"), "settings.json");
}

function extensionDirectory() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "app.asar.unpacked", "browser-extension")
    : path.resolve(__dirname, "..", "browser-extension");
}

function loadSettings() {
  downloadDirectory = app.getPath("downloads");
  let settings = {};
  try {
    settings = JSON.parse(fs.readFileSync(settingsPath(), "utf8"));
    if (
      typeof settings.downloadDirectory === "string" &&
      fs.existsSync(settings.downloadDirectory)
    ) {
      downloadDirectory = settings.downloadDirectory;
    }
    alwaysOnTop = settings.alwaysOnTop === true;
    preferences = { ...preferences, ...(settings.preferences || {}) };
  } catch {
    // First launch or an unreadable settings file falls back to Downloads.
  }
  if (
    safeStorage.isEncryptionAvailable() &&
    typeof settings.encryptedPairingCode === "string"
  ) {
    try {
      const savedCode = safeStorage.decryptString(
        Buffer.from(settings.encryptedPairingCode, "base64"),
      );
      if (/^\d{6}$/.test(savedCode)) pairingCode = savedCode;
    } catch {
      // A credential from another OS account or installation is replaced below.
    }
  }
  if (
    safeStorage.isEncryptionAvailable() &&
    typeof settings.encryptedCompanionTokens === "string"
  ) {
    try {
      const saved = JSON.parse(
        safeStorage.decryptString(
          Buffer.from(settings.encryptedCompanionTokens, "base64"),
        ),
      );
      for (const token of saved) companionTokens.add(token);
    } catch {
      // Unreadable keys only mean the extension asks to connect again.
    }
  }
  if (!pairingCode) {
    pairingCode = crypto.randomInt(100_000, 1_000_000).toString();
  }
  encryptedPairingCode = safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(pairingCode).toString("base64")
    : "";
  saveSettings();
}

function saveSettings() {
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(
    settingsPath(),
    JSON.stringify(
      {
        alwaysOnTop,
        downloadDirectory,
        downloadRightsConfirmed: false,
        encryptedCompanionTokens: safeStorage.isEncryptionAvailable()
          ? safeStorage
              .encryptString(JSON.stringify([...companionTokens].slice(-10)))
              .toString("base64")
          : "",
        encryptedPairingCode,
        preferences,
      },
      null,
      2,
    ),
    "utf8",
  );
}

function finishDownload(
  descriptor,
  { filename = "", outputPath = "", reason, state },
) {
  const { pageUrl = "", title = "", url } = descriptor;
  let size = 0;
  let fingerprint = "";
  if (state === "completed") {
    completedDownloadPaths.add(path.resolve(outputPath));
  }
  if (state === "completed" && outputPath && fs.existsSync(outputPath)) {
    try {
      const stats = fs.statSync(outputPath);
      size = stats.size;
      const sampleSize = Math.min(stats.size, 256 * 1024);
      const handle = fs.openSync(outputPath, "r");
      const first = Buffer.alloc(sampleSize);
      const last = Buffer.alloc(sampleSize);
      fs.readSync(handle, first, 0, sampleSize, 0);
      fs.readSync(
        handle,
        last,
        0,
        sampleSize,
        Math.max(0, stats.size - sampleSize),
      );
      fs.closeSync(handle);
      fingerprint = crypto
        .createHash("sha256")
        .update(String(stats.size))
        .update(first)
        .update(last)
        .digest("hex");
      if (appData?.hasFingerprint(fingerprint)) {
        send("app:notice", {
          message: "This file matches a previously completed download.",
        });
      }
    } catch {
      fingerprint = "";
    }
  }
  appData?.addHistory({
    completedAt: new Date().toISOString(),
    filename,
    fingerprint,
    id: crypto.randomUUID(),
    pageUrl,
    path: state === "completed" ? outputPath : "",
    reason: reason?.message || "",
    // What "Try again" needs.
    request: state === "completed" ? undefined : descriptor,
    size,
    sourceUrl: linksOf(descriptor).url,
    state,
    title,
  });
  send("download:finished", {
    filename,
    path: state === "completed" ? outputPath : "",
    reason: reason?.message || "",
    state,
    url,
  });
  appData?.log(
    state === "interrupted" ? "error" : "info",
    "download-finished",
    {
      filename,
      reason: reason?.code,
      state,
    },
  );
  if (
    state !== "cancelled" &&
    preferences.nativeNotifications &&
    Notification.isSupported()
  ) {
    new Notification({
      body:
        state === "completed"
          ? `${filename} was saved successfully.`
          : `${filename || title || "A file"}: ${reason?.message}`,
      title: state === "completed" ? "Download complete" : "Download failed",
    }).show();
  }
}

async function attemptDownload(descriptor) {
  const started = downloader.save(descriptor);
  if (started) return started;
  const [requestUrl] = await mediaSource(
    [linksOf(descriptor).url],
    refererFor(descriptor.pageUrl),
    { byBrowser: true },
  );
  return new Promise((resolve) => {
    pendingDownloadMetadata.set(requestUrl, descriptor);
    pendingDownloadResolvers.set(requestUrl, resolve);
    session.fromPartition(MEDIA_PARTITION).downloadURL(requestUrl);
  });
}

function createDownloadQueue() {
  return new DownloadQueue({
    concurrency: () =>
      Math.max(1, Math.min(6, Number(preferences.concurrentDownloads) || 2)),
    isHeld: () => preferences.pauseOnBattery && runningOnBattery,
    onError: (error) =>
      appData?.log("error", "queued-download-failed", {
        message: error.message,
      }),
    run: runDownload,
    send,
    statePath: path.join(app.getPath("userData"), "download-queue.json"),
  });
}

function previewDirectory() {
  return path.join(app.getPath("temp"), "media-scout-previews");
}

function cleanupTemporaryFiles() {
  const now = Date.now();
  const targets = [
    {
      directory: app.getPath("temp"),
      maxAge: 24 * 60 * 60 * 1000,
      matches: (name) => /\.working(?:\.(?:mp3|mp4))?$/.test(name),
    },
    {
      directory: downloadDirectory,
      maxAge: 7 * 24 * 60 * 60 * 1000,
      matches: isWorkingFile,
    },
    {
      directory: previewDirectory(),
      maxAge: 7 * 24 * 60 * 60 * 1000,
      matches: (name) => /\.mp4$/.test(name) || isWorkingFile(name),
    },
  ];
  for (const target of targets) {
    if (!fs.existsSync(target.directory)) continue;
    for (const entry of fs.readdirSync(target.directory, {
      withFileTypes: true,
    })) {
      if (!entry.isFile() || !target.matches(entry.name)) continue;
      const filePath = path.join(target.directory, entry.name);
      try {
        const stats = fs.statSync(filePath);
        if (now - stats.mtimeMs > target.maxAge) {
          fs.rmSync(filePath, { force: true });
          fs.rmSync(`${filePath}.json`, { force: true });
        } else if (/\.working(?:\.(?:mp3|mp4))?$/.test(entry.name)) {
          let metadata = {};
          try {
            metadata = JSON.parse(fs.readFileSync(`${filePath}.json`, "utf8"));
          } catch {
            metadata = {};
          }
          recoverableFiles.push({
            ...metadata,
            modifiedAt: stats.mtime.toISOString(),
            name: entry.name,
            path: filePath,
          });
        }
      } catch (error) {
        console.error("[media-scout] temporary file cleanup failed", {
          file: entry.name,
          message: error.message,
        });
      }
    }
  }
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function mediaKey(url) {
  const parsed = parseHttpUrl(url);
  return parsed ? `${parsed.hostname.toLowerCase()}${parsed.pathname}` : url;
}

function addDetectedMedia(media) {
  const page = media.pageUrl ? parseHttpUrl(media.pageUrl) : null;
  const instagramPost =
    page &&
    /(^|\.)instagram\.com$/i.test(page.hostname) &&
    (/\/(?:p|reel|reels|tv)\/[^/]+/i.test(page.pathname) ||
      page.searchParams.has("modal_id"));
  // YouTube serves every video from the same path, so those go by page too.
  const youtubePage = page && /(^|\.)youtube\.com$/i.test(page.hostname);
  const key =
    page && (youtubePage || media.source === "Public page resolver")
      ? instagramPost
        ? `page:${page.hostname.toLowerCase()}${page.pathname}:${mediaKey(media.url)}`
        : `page:${media.pageUrl}`
      : mediaKey(media.url);
  if (detectedKeys.has(key)) return false;
  detectedKeys.add(key);
  detectedUrls.add(media.url);
  const referer = refererFor(media.pageUrl, Boolean(media.analysis?.audioUrl));
  if (referer) {
    for (const url of [
      media.url,
      media.analysis?.audioUrl,
      ...(media.variants || []).map((variant) => variant.url),
    ]) {
      if (url) mediaReferers.set(url, referer);
    }
  }
  if (
    media.extension === ".m3u8" ||
    ["application/vnd.apple.mpegurl", "application/x-mpegurl"].includes(
      media.mime,
    )
  ) {
    detectedHlsUrls.add(media.url);
  }
  if (media.analysis?.audioUrl) detectedUrls.add(media.analysis.audioUrl);
  for (const subtitle of media.subtitles || []) {
    if (subtitle.url) detectedUrls.add(subtitle.url);
  }
  for (const variant of media.variants || []) {
    if (variant.url) detectedUrls.add(variant.url);
  }
  send("media:detected", media);
  return true;
}

function resolverPreferences() {
  const { authorizedDomains, maxHeight, preferH264 } = preferences;
  return { authorizedDomains, maxHeight, preferH264 };
}

function resolvePage(rawUrl, overrides = {}) {
  return resolvePublicPage(rawUrl, { ...resolverPreferences(), ...overrides });
}

// Also answers with { playlist } for a link to one, for the user to pick from.
async function resolveAndCapture(rawUrl, source = "Public page resolver") {
  const playlistUrl = normalizePlaylistUrl(rawUrl);
  const resolved = playlistUrl
    ? await listPlaylist(playlistUrl)
    : await resolvePage(rawUrl);
  if (!resolved.ok) {
    lastResolverError = resolved.reason || "Unknown resolver error.";
    appData?.log("error", "resolve-failed", {
      reason: lastResolverError,
      url: rawUrl,
    });
    return resolved;
  }
  lastResolverError = "";
  if (resolved.playlist) return { ...resolved, added: 0 };
  let added = 0;
  for (const url of resolved.candidates) {
    const parsed = parseHttpUrl(url);
    if (!parsed) continue;
    const classification = classifyMedia(
      parsed.href,
      resolved.candidateTypes?.[parsed.href] || "",
    );
    const genericProvider = [
      "authorized-domain",
      "direct-media",
      "internet-archive",
      "public-content",
    ].includes(resolved.provider);
    if (genericProvider && !classification.allowed) continue;
    const extension =
      classification.extension || path.extname(parsed.pathname) || ".mp4";
    const mime = displayMime(parsed.href, classification);
    const analysis = resolved.analysis
      ? {
          ...resolved.analysis,
          audioUrl:
            resolved.analysis.audioUrl ||
            resolved.analysis.audioSourceUrl ||
            "",
        }
      : null;
    if (analysis) delete analysis.audioSourceUrl;
    if (
      addDetectedMedia({
        allowed: true,
        analysis,
        detectedAt: new Date().toISOString(),
        extension,
        hostname: parsed.hostname,
        mime,
        pageHost: new URL(resolved.pageUrl).hostname,
        pageUrl: resolved.pageUrl,
        size: resolved.candidateSizes?.[parsed.href] || 0,
        source,
        subtitles: resolved.subtitles || [],
        thumbnail: resolved.thumbnail || "",
        title: resolved.title || "",
        variants: resolved.variants || [],
        url: parsed.href,
      })
    )
      added += 1;
  }
  return { added, ok: true };
}

function configureMediaSession() {
  const mediaSession = session.fromPartition(MEDIA_PARTITION);

  mediaSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const referer = mediaReferers.get(details.url);
    callback({
      requestHeaders: referer
        ? {
            ...details.requestHeaders,
            Referer: referer,
            "User-Agent": USER_AGENT,
          }
        : details.requestHeaders,
    });
  });

  mediaSession.on("will-download", (_event, item) => {
    // getURL() is the final address after redirects; the queue and the UI know
    // the download by the one that was requested.
    const startUrl = item.getURLChain()[0] || item.getURL();
    const metadata = pendingDownloadMetadata.get(startUrl) || {};
    const requestedUrl = metadata.url || startUrl;
    activeDownloadHandles.set(requestedUrl, item);
    const reportedState = resumeWhenInterrupted(item);
    const itemExtension = path.extname(item.getFilename()) || ".mp4";
    const savePath = availablePath(
      downloadDirectory,
      downloader.filenameFor(
        {
          pageUrl: metadata.pageUrl,
          title: metadata.title || path.parse(item.getFilename()).name,
        },
        itemExtension,
      ),
    );
    const filename = path.basename(savePath);
    item.setSavePath(savePath);
    send("download:started", {
      filename,
      url: requestedUrl,
    });

    // Some servers answer an expired link with a web page.
    const isWebPage = item.getMimeType() === "text/html";
    if (isWebPage) item.cancel();

    item.once("done", async (_downloadEvent, doneState) => {
      const state = isWebPage ? "interrupted" : reportedState(doneState);
      const bytesLeft = item.getTotalBytes() - item.getReceivedBytes();
      activeDownloadHandles.delete(requestedUrl);
      pendingDownloadMetadata.delete(startUrl);
      const finish = pendingDownloadResolvers.get(startUrl);
      pendingDownloadResolvers.delete(startUrl);
      let reason;
      if (isWebPage) reason = failureReason("HTTP Error 404");
      else if (state === "interrupted" && !appClosing) {
        reason = await directFailureReason(startUrl, {
          bytesLeft,
          directory: downloadDirectory,
        });
      }
      finish?.({ filename, outputPath: savePath, reason, state });
    });

    item.on("updated", (_downloadEvent, state) => {
      // Giving up on a download reports one last update after it is done.
      if (activeDownloadHandles.get(requestedUrl) !== item) return;
      const totalBytes = item.getTotalBytes();
      const receivedBytes = item.getReceivedBytes();
      send("download:progress", {
        filename,
        phase:
          state === "interrupted"
            ? "Connection lost. Reconnecting…"
            : undefined,
        receivedBytes,
        state,
        totalBytes,
        url: requestedUrl,
      });
    });
  });
}

async function approveCompanion({ number, signal }) {
  showMainWindow();
  mainWindow.flashFrame(true);
  const { response } = await dialog.showMessageBox(mainWindow, {
    buttons: ["Allow", "Deny"],
    cancelId: 1,
    defaultId: 1,
    detail:
      `The extension icon should show the number ${number}. ` +
      "Allow only if you just clicked Connect.",
    message: "A browser extension wants to connect to Media Scout.",
    noLink: true,
    signal,
    title: "Connect browser extension",
    type: "question",
  });
  mainWindow.flashFrame(false);
  return response === 0 && !signal.aborted;
}

function launchCaptureBridge() {
  clearTimeout(captureBridgeRetryTimer);
  captureBridge = startCaptureBridge(
    (media) => addDetectedMedia(media),
    BRIDGE_PORT,
    async () => resolverPreferences(),
    {
      log: (...args) => appData?.log(...args),
      pairingCode,
      tokens: companionTokens,
      onTokensChanged: saveSettings,
      approvePairing: approveCompanion,
      getAuthorizedDomains: () => preferences.authorizedDomains,
      appChannel: APP_CHANNEL,
      appVersion: app.getVersion(),
    },
  );
  captureBridge.once("error", () => {
    captureBridge = null;
    if (!appClosing) {
      captureBridgeRetryTimer = setTimeout(launchCaptureBridge, 1_500);
    }
  });
}

function createWindow() {
  const appIcon = loadAppIcon();
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 690,
    minWidth: 720,
    minHeight: 520,
    center: true,
    resizable: true,
    maximizable: true,
    fullscreenable: true,
    title: app.isPackaged ? APP_NAME : `${APP_NAME} — LOCAL DEV`,
    icon: appIcon,
    backgroundColor: "#171316",
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: MEDIA_PARTITION,
    },
  });
  if (!appIcon.isEmpty()) mainWindow.setIcon(appIcon);
  mainWindow.setAlwaysOnTop(alwaysOnTop);
  mainWindow.on("close", (event) => {
    if (!appClosing && preferences.closeBehavior === "tray") {
      event.preventDefault();
      mainWindow.hide();
      tray?.displayBalloon?.({
        content: "Media Scout is still running in the background.",
        title: "Media Scout",
      });
    }
  });

  // The window only ever shows the app's own page, whatever is dropped on it.
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.loadFile(path.join(__dirname, "index.html"));

  takeScreenshotIfAsked({
    addMedia: addDetectedMedia,
    quit: () => app.quit(),
    resolvePage: resolveAndCapture,
    webContents: mainWindow.webContents,
  });
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  mainWindow.show();
  mainWindow.restore();
  mainWindow.focus();
}

function createTray() {
  const icon = loadAppIcon();
  if (icon.isEmpty()) return;
  tray = new Tray(icon.resize({ height: 32, width: 32 }));
  tray.setToolTip(app.isPackaged ? APP_NAME : `${APP_NAME} — LOCAL DEV`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { click: showMainWindow, label: "Open Media Scout" },
      {
        click: () => {
          appClosing = true;
          app.quit();
        },
        label: "Quit",
      },
    ]),
  );
  tray.on("double-click", showMainWindow);
}

app.whenReady().then(() => {
  if (!isFirstInstance) return;
  appData = new AppData(app.getPath("userData"));
  for (const entry of appData.getHistory()) {
    if (
      entry.state === "completed" &&
      entry.path &&
      fs.existsSync(entry.path)
    ) {
      completedDownloadPaths.add(path.resolve(entry.path));
    }
  }
  loadSettings();
  runningOnBattery = powerMonitor.isOnBatteryPower();
  powerMonitor.on("on-battery", () => {
    runningOnBattery = true;
    if (!preferences.pauseOnBattery) return;
    batteryPause.pause(activeDownloadHandles.values());
  });
  powerMonitor.on("on-ac", () => {
    runningOnBattery = false;
    batteryPause.resume(activeDownloadHandles.values());
    downloadQueue.pump();
  });
  app.setLoginItemSettings({ openAtLogin: preferences.openAtLogin === true });
  cleanupTemporaryFiles();
  configureMediaSession();
  previews = createPreviews({
    directory: previewDirectory(),
    ffmpegPath,
    mediaSource,
    spawnChild: (...args) => children.spawn(...args),
  });
  ytDlpUpdater = new YtDlpUpdater({
    bundledPath: BUNDLED_YT_DLP_PATH,
    directory: path.join(app.getPath("userData"), "yt-dlp"),
    log: (...args) => appData.log(...args),
  });
  const ytDlpReady = ytDlpUpdater.start();
  downloadQueue = createDownloadQueue();
  downloadQueue.restore();
  launchCaptureBridge();
  createWindow();
  createTray();
  updater = configureUpdates(send, (...args) => appData.log(...args));
  if (app.isPackaged) {
    setTimeout(() => updater.checkForUpdates().catch(() => {}), 4_000);
    const updateYtDlpIfDue = async () => {
      await ytDlpReady;
      if (preferences.autoUpdateYtDlp && ytDlpUpdater.isDue()) {
        await ytDlpUpdater.check();
      }
    };
    setTimeout(updateYtDlpIfDue, 10_000);
    ytDlpTimer = setInterval(updateYtDlpIfDue, 60 * 60 * 1000);
  }
  clipboardTimer = setInterval(() => {
    if (!preferences.clipboardMonitoring) return;
    const value = clipboard.readText().trim();
    if (!value || value === lastClipboardText) return;
    lastClipboardText = value;
    const supportedUrl =
      normalizePlaylistUrl(value) ||
      normalizePublicPage(value, {
        authorizedDomains: preferences.authorizedDomains,
      });
    if (supportedUrl) send("clipboard:suggestion", { url: supportedUrl });
  }, 1_500);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => {
  appClosing = true;
  downloadQueue?.close();
  clearTimeout(captureBridgeRetryTimer);
  clearInterval(ytDlpTimer);
  clearInterval(clipboardTimer);
  if (captureBridge) captureBridge.shutdown();
  // The saved queue starts these again, so what they wrote is of no more use.
  for (const { temporaryPath } of children.cancelAllNow()) {
    if (temporaryPath) removeWorkingFilesNow(temporaryPath);
  }
  tray?.destroy();
});

app.on("window-all-closed", () => {
  if (preferences.closeBehavior !== "tray" && process.platform !== "darwin") {
    app.quit();
  }
});

ipcMain.handle("navigation:validate", (_event, rawUrl) => {
  const parsed = parseHttpUrl(rawUrl);
  if (!parsed)
    return { ok: false, message: "Enter a valid http:// or https:// address." };
  return { ok: true, url: parsed.href };
});

ipcMain.handle("app:get-config", () => ({
  appChannel: APP_CHANNEL,
  appVersion: app.getVersion(),
  bridgePort: BRIDGE_PORT,
  extensionPath: extensionDirectory(),
  startUrl: process.env.MEDIA_SCOUT_START_URL || DEFAULT_START_URL,
  downloadDirectory,
  alwaysOnTop,
  downloadRightsConfirmed,
  pairingCode,
  preferences,
}));

ipcMain.handle("settings:update-preferences", (_event, nextPreferences) => {
  preferences = {
    ...preferences,
    ...Object.fromEntries(
      Object.entries(nextPreferences || {}).filter(([key]) =>
        Object.hasOwn(preferences, key),
      ),
    ),
  };
  app.setLoginItemSettings({ openAtLogin: preferences.openAtLogin === true });
  saveSettings();
  if (!preferences.pauseOnBattery) {
    batteryPause.resume(activeDownloadHandles.values());
  }
  downloadQueue.pump();
  return { ok: true, preferences };
});

ipcMain.handle("settings:confirm-download-rights", () => {
  downloadRightsConfirmed = true;
  saveSettings();
  return { ok: true };
});

ipcMain.handle("window:toggle-always-on-top", () => {
  alwaysOnTop = !mainWindow.isAlwaysOnTop();
  mainWindow.setAlwaysOnTop(alwaysOnTop);
  saveSettings();
  return { alwaysOnTop, ok: true };
});

ipcMain.handle("window:minimize", () => {
  mainWindow.minimize();
});

ipcMain.handle("window:toggle-maximize", () => {
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
  return { maximized: mainWindow.isMaximized() };
});

ipcMain.handle("window:close", () => {
  mainWindow.close();
});

ipcMain.handle("settings:choose-download-directory", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    defaultPath: downloadDirectory,
    properties: ["openDirectory", "createDirectory"],
    title: "Choose download location",
  });
  if (result.canceled || !result.filePaths[0]) {
    return { cancelled: true, ok: false };
  }
  downloadDirectory = result.filePaths[0];
  saveSettings();
  return { downloadDirectory, ok: true };
});

ipcMain.handle("extension:copy-path", () => {
  const extensionPath = extensionDirectory();
  clipboard.writeText(extensionPath);
  return { ok: true };
});

ipcMain.handle("extension:show-folder", () => {
  const extensionPath = extensionDirectory();
  if (!fs.existsSync(path.join(extensionPath, "manifest.json"))) {
    return {
      ok: false,
      message: "The packaged browser companion folder is unavailable.",
    };
  }
  shell.openPath(extensionPath);
  return { ok: true, extensionPath };
});

ipcMain.handle("extension:force-refresh", () => {
  if (!captureBridge?.listening) {
    return {
      ok: false,
      message: "The browser companion bridge is unavailable.",
    };
  }
  if (!captureBridge.isPaired()) {
    return {
      ok: false,
      message: "Pair the browser companion before forcing a refresh.",
    };
  }
  captureBridge.enqueueCommand({
    createdAt: Date.now(),
    type: "capture-active",
  });
  appData?.log("info", "force-refresh-requested");
  return { ok: true };
});

ipcMain.handle("extension:status", () => {
  let manifestVersion = "";
  let extensionAvailable = false;
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(extensionDirectory(), "manifest.json"), "utf8"),
    );
    manifestVersion = String(manifest.version || "");
    extensionAvailable = true;
  } catch {
    extensionAvailable = false;
  }
  // Extensions from before 0.7.12 do not report their version.
  const outdatedVersion = captureBridge
    ?.extensionVersions()
    .find((version) => compareVersions(version || 0, manifestVersion) < 0);
  return {
    appChannel: APP_CHANNEL,
    appVersion: app.getVersion(),
    bridgeOnline: Boolean(captureBridge?.listening),
    connected: Boolean(captureBridge?.isPaired()),
    extensionAvailable,
    extensionOutdated: outdatedVersion !== undefined,
    extensionVersion: outdatedVersion || "",
    manifestVersion,
    ok: true,
  };
});

ipcMain.handle("extension:reset-pairing", () => {
  pairingCode = crypto.randomInt(100_000, 1_000_000).toString();
  encryptedPairingCode = safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(pairingCode).toString("base64")
    : "";
  companionTokens.clear();
  saveSettings();
  captureBridge?.shutdown();
  launchCaptureBridge();
  return { ok: true };
});

ipcMain.handle("page:resolve", async (_event, rawUrl) => {
  return resolveAndCapture(rawUrl);
});

ipcMain.handle("media:copy", (_event, url) => {
  const parsed = parseHttpUrl(url);
  if (!parsed || !detectedUrls.has(parsed.href)) {
    return {
      ok: false,
      message: "This link is not an approved detected media request.",
    };
  }
  clipboard.writeText(parsed.href);
  return { ok: true };
});

function downloadType({ audioUrl, pageUrl, url }) {
  const pageHost = parseHttpUrl(pageUrl)?.hostname;
  if (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(pageHost)) {
    return "youtube";
  }
  if (audioUrl) return "merge";
  return classifyMedia(url).isHls || detectedHlsUrls.has(url)
    ? "hls"
    : "direct";
}

const validHeight = (value) =>
  Number.isInteger(value) && value > 0 && value < 10_000 ? value : 0;

ipcMain.handle("media:download", (_event, request = {}) => {
  const links = {};
  for (const [name, message] of [
    ["url", "This link is not an approved detected media request."],
    ["audioUrl", "The detected audio track is unavailable."],
    ["subtitleUrl", "The detected subtitle is unavailable."],
  ]) {
    links[name] = "";
    if (!request[name] && name !== "url") continue;
    links[name] = parseHttpUrl(request[name])?.href;
    if (!detectedUrls.has(links[name])) return { ok: false, message };
  }
  if (!downloadRightsConfirmed) return { ok: false, needsPermission: true };

  const pageUrl = parseHttpUrl(request.pageUrl)?.href || "";
  const audioOnly = request.audioOnly === true;
  const { auto, code } = request.subtitle || {};
  // Tells saving the sound of a video apart from saving the video.
  const id = new URL(links.url);
  if (audioOnly) id.hash = "audio";
  return downloadQueue.enqueue({
    audioOnly,
    height: validHeight(request.height),
    links,
    pageUrl,
    subtitle: /^[a-z][\w-]*$/i.test(code || "")
      ? { auto: auto === true, code }
      : undefined,
    title: String(request.title || ""),
    type: downloadType({ ...links, pageUrl }),
    url: id.href,
  });
});

ipcMain.handle("playlist:download", (_event, request = {}) => {
  if (!downloadRightsConfirmed) return { ok: false, needsPermission: true };
  const audioOnly = request.audioOnly === true;
  const entries = Array.isArray(request.entries) ? request.entries : [];
  const added = downloadQueue.enqueueAll(
    entries.flatMap(({ title, url }) => {
      const pageUrl = normalizePublicPage(url);
      if (!pageUrl || downloadType({ pageUrl, url }) !== "youtube") return [];
      return {
        audioOnly,
        height: validHeight(request.height),
        pageUrl,
        title: String(title || ""),
        type: "youtube",
        url: audioOnly ? `${pageUrl}#audio` : pageUrl,
      };
    }),
  );
  return { added, ok: true };
});

function cancelActive(handle) {
  if (typeof handle.cancel === "function") handle.cancel();
  else if (typeof handle.kill === "function") cancelChild(handle);
}

ipcMain.handle("media:cancel", (_event, url) => {
  const parsed = parseHttpUrl(url);
  if (!parsed) return { ok: false };
  if (downloadQueue.cancelWaiting(parsed.href)) return { ok: true };
  const handle = activeDownloadHandles.get(parsed.href);
  if (!handle) return { ok: false, message: "Download is no longer active." };
  cancelActive(handle);
  return { ok: true };
});

ipcMain.handle("downloads:cancel-all", () => {
  downloadQueue.cancelAllWaiting();
  for (const handle of [...activeDownloadHandles.values()]) {
    cancelActive(handle);
  }
  return { ok: true };
});

ipcMain.handle("history:retry", (_event, id) => {
  if (!downloadRightsConfirmed) {
    return { message: "Save one item first to confirm rights.", ok: false };
  }
  const request = appData
    .getHistory()
    .find((entry) => entry.id === id)?.request;
  if (!parseHttpUrl(request?.url)) return { ok: false };
  return downloadQueue.enqueue(request, { stale: true });
});

ipcMain.handle("media:toggle-pause", (_event, url) => {
  const parsed = parseHttpUrl(url);
  const handle = parsed ? activeDownloadHandles.get(parsed.href) : null;
  if (!handle || typeof handle.pause !== "function") {
    return {
      ok: false,
      message: "Pause is unavailable while media is being merged or converted.",
    };
  }
  batteryPause.forget(handle);
  if (handle.isPaused()) {
    handle.resume();
    return { ok: true, paused: false };
  }
  handle.pause();
  return { ok: true, paused: true };
});

ipcMain.handle(
  "media:compatible-preview",
  async (_event, url, audioUrl = "") => {
    const parsed = parseHttpUrl(url);
    const parsedAudio = audioUrl ? parseHttpUrl(audioUrl) : null;
    if (!parsed || !detectedUrls.has(parsed.href)) {
      return {
        ok: false,
        message: "This is not an approved detected media request.",
      };
    }
    if (audioUrl && (!parsedAudio || !detectedUrls.has(parsedAudio.href))) {
      return { ok: false, message: "The detected audio track is unavailable." };
    }
    return previews.convert(parsed.href, parsedAudio?.href || "", (source) =>
      mediaReferers.get(source),
    );
  },
);

ipcMain.handle("media:open-browser", (_event, url) => {
  const parsed = parseHttpUrl(url);
  if (!parsed || !detectedUrls.has(parsed.href)) {
    return {
      ok: false,
      message: "This link is not an approved detected media request.",
    };
  }
  if (!captureBridge)
    return { ok: false, message: "The browser bridge is unavailable." };
  captureBridge.enqueueCommand({
    createdAt: Date.now(),
    type: "open-media",
    url: parsed.href,
  });
  return { ok: true };
});

ipcMain.handle("media:clear", () => {
  detectedUrls.clear();
  detectedHlsUrls.clear();
  detectedKeys.clear();
  mediaReferers.clear();
  return { ok: true };
});

ipcMain.handle("media:export-metadata", async (_event, entries) => {
  const safeEntries = (Array.isArray(entries) ? entries : [])
    .filter((entry) => {
      const parsed = parseHttpUrl(entry?.url);
      return parsed && detectedUrls.has(parsed.href);
    })
    .slice(0, 500)
    .map((entry) => ({
      detectedAt: entry.detectedAt,
      extension: entry.extension,
      mime: entry.mime,
      pageUrl: entry.pageUrl,
      size: entry.size,
      source: entry.source,
      title: entry.title,
      url: entry.url,
    }));
  if (!safeEntries.length) return { ok: false };
  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: path.join(
      app.getPath("documents"),
      `media-scout-captures-${Date.now()}.json`,
    ),
    filters: [{ extensions: ["json"], name: "JSON" }],
  });
  if (result.canceled || !result.filePath)
    return { ok: false, cancelled: true };
  fs.writeFileSync(result.filePath, JSON.stringify(safeEntries, null, 2));
  return { ok: true, path: result.filePath };
});

ipcMain.handle("file:show", (_event, filePath) => {
  if (typeof filePath !== "string") return { ok: false };
  const resolved = path.resolve(filePath);
  if (!completedDownloadPaths.has(resolved) || !fs.existsSync(resolved)) {
    return {
      ok: false,
      message: "This file is not a completed Media Scout download.",
    };
  }
  shell.showItemInFolder(resolved);
  return { ok: true };
});

ipcMain.handle("file:open", async (_event, filePath) => {
  if (typeof filePath !== "string") return { ok: false };
  const resolved = path.resolve(filePath);
  if (!completedDownloadPaths.has(resolved) || !fs.existsSync(resolved)) {
    return { ok: false, message: "This file is unavailable." };
  }
  const message = await shell.openPath(resolved);
  return message ? { ok: false, message } : { ok: true };
});

ipcMain.handle("history:list", () => appData.getHistory());

ipcMain.handle("downloads:list", () => downloadQueue.list());

ipcMain.handle("downloads:reorder", (_event, jobId, direction) => ({
  ok: downloadQueue.move(jobId, direction),
}));

ipcMain.handle("downloads:pause-all", () => {
  let paused = 0;
  for (const handle of activeDownloadHandles.values()) {
    batteryPause.forget(handle);
    if (typeof handle.pause === "function" && !handle.isPaused?.()) {
      handle.pause();
      paused += 1;
    }
  }
  return { ok: true, paused };
});

ipcMain.handle("history:clear", () => {
  appData.clearHistory();
  return { ok: true };
});

ipcMain.handle("capture:batch", async (_event, values) => {
  const urls = [...new Set(Array.isArray(values) ? values : [])].slice(0, 50);
  const results = await mapLimit(urls, 4, async (url) => {
    try {
      return { url, ...(await resolveAndCapture(url, "Batch capture")) };
    } catch (error) {
      appData.log("error", "batch-resolve-failed", {
        message: error.message,
        url,
      });
      return { ok: false, reason: "Resolver failed.", url };
    }
  });
  return { ok: true, results };
});

ipcMain.handle("diagnostics:get", () => {
  let downloadDirectoryWritable = false;
  try {
    fs.accessSync(downloadDirectory, fs.constants.W_OK);
    downloadDirectoryWritable = true;
  } catch {
    downloadDirectoryWritable = false;
  }
  return appData.diagnosticReport({
    appVersion: app.getVersion(),
    bridgeOnline: Boolean(captureBridge?.listening),
    downloadDirectory,
    downloadDirectoryWritable,
    electronVersion: process.versions.electron,
    ffmpegPath: path.basename(ffmpegPath),
    pendingProcesses: children.active.size,
    runningOnBattery,
    platform: process.platform,
    platformResolvers: "Instagram, YouTube, Bilibili, Douyin configured",
    recoverableFiles: recoverableFiles.length,
    resolverStatus: lastResolverError || "Ready",
    ytDlpVersion: ytDlpUpdater.version || "Unknown",
  });
});

ipcMain.handle("diagnostics:export", async () => {
  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: path.join(
      app.getPath("documents"),
      `media-scout-diagnostics-${Date.now()}.json`,
    ),
    filters: [{ extensions: ["json"], name: "JSON" }],
  });
  if (result.canceled || !result.filePath)
    return { ok: false, cancelled: true };
  const report = appData.diagnosticReport({
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    platform: process.platform,
  });
  fs.writeFileSync(result.filePath, JSON.stringify(report, null, 2), "utf8");
  return { ok: true, path: result.filePath };
});

ipcMain.handle("privacy:clear-data", async () => {
  appData.clearHistory();
  appData.clearLogs();
  detectedUrls.clear();
  detectedHlsUrls.clear();
  detectedKeys.clear();
  mediaReferers.clear();
  preferences = { ...DEFAULT_PREFERENCES };
  companionTokens.clear();
  fs.rmSync(settingsPath(), { force: true });
  fs.rmSync(previewDirectory(), { force: true, recursive: true });
  await session.fromPartition(MEDIA_PARTITION).clearStorageData();
  return { ok: true };
});

ipcMain.handle("recovery:list", () =>
  recoverableFiles.map((file) => ({ ...file })),
);

ipcMain.handle("recovery:remove", (_event, filePath) => {
  const index = recoverableFiles.findIndex((file) => file.path === filePath);
  if (index < 0) return { ok: false };
  fs.rmSync(recoverableFiles[index].path, { force: true });
  fs.rmSync(`${recoverableFiles[index].path}.json`, { force: true });
  recoverableFiles.splice(index, 1);
  return { ok: true };
});

ipcMain.handle("recovery:retry", async (_event, filePath) => {
  const index = recoverableFiles.findIndex((file) => file.path === filePath);
  if (index < 0) return { ok: false };
  const file = recoverableFiles[index];
  fs.rmSync(file.path, { force: true });
  fs.rmSync(`${file.path}.json`, { force: true });
  recoverableFiles.splice(index, 1);
  if (file.pageUrl)
    return resolveAndCapture(file.pageUrl, "Recovered download");
  const parsed = parseHttpUrl(file.sourceUrl);
  if (!parsed)
    return { ok: false, message: "No reusable source URL was recorded." };
  addDetectedMedia({
    allowed: true,
    detectedAt: new Date().toISOString(),
    extension: path.extname(parsed.pathname) || ".mp4",
    hostname: parsed.hostname,
    mime: "video/mp4",
    pageHost: parsed.hostname,
    size: 0,
    source: "Recovered download",
    title: file.title || "",
    url: parsed.href,
  });
  return { ok: true };
});

ipcMain.handle("yt-dlp:update", () => ytDlpUpdater.check());

ipcMain.handle("update:check", async () => {
  if (!app.isPackaged) {
    return { ok: false, message: "Updates are available in packaged builds." };
  }
  await updater.checkForUpdates();
  return { ok: true };
});

ipcMain.handle("update:download", async () => {
  await updater.downloadUpdate();
  return { ok: true };
});

ipcMain.handle("update:install", async () => {
  if (downloadQueue.activeCount) {
    const { response } = await dialog.showMessageBox(mainWindow, {
      buttons: ["Update now", "Later"],
      cancelId: 1,
      defaultId: 1,
      message: "Downloads are still running.",
      detail: "Updating restarts Media Scout and starts them again.",
      noLink: true,
      type: "question",
    });
    if (response !== 0) return;
  }
  appClosing = true;
  // Install silently over the current version, then reopen.
  updater.quitAndInstall(true, true);
});

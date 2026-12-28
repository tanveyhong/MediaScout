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
  nativeTheme,
  Notification,
  powerMonitor,
  safeStorage,
  session,
  Tray,
} = require("electron");
const { AppData } = require("./app-data");
const { ChildProcesses } = require("./child-tree");
const { DetectedMedia, mediaFromResolved } = require("./detected-media");
const { BatteryPause, resumeWhenInterrupted } = require("./download-item");
const { DownloadQueue } = require("./download-queue");
const { createDownloadRunner } = require("./download-runner");
const { createDownloader } = require("./downloader");
const { directFailureReason, failureReason } = require("./failure-reason");
const { linksOf, withFreshLinks } = require("./fresh-links");
const { registerIpcHandlers } = require("./ipc");
const { listPlaylist, normalizePlaylistUrl } = require("./playlists");
const { availablePath } = require("./filenames");
const { createMediaSource } = require("./media-source");
const { createPreviews } = require("./previews");
const { takeScreenshotIfAsked } = require("./screenshot-mode");
const { Settings } = require("./settings");
const {
  cleanUpTemporaryFiles,
  fileFingerprint,
  UNFINISHED,
} = require("./temporary-files");
const { isWorkingFile, removeWorkingFilesNow } = require("./working-files");
const { BUNDLED_YT_DLP_PATH } = require("./yt-dlp");
const { YtDlpUpdater } = require("./yt-dlp-updater");
const { configureUpdates } = require("./update-service");
const { refererFor, USER_AGENT } = require("./media-headers");
const { normalizePublicPage, resolvePublicPage } = require("./page-resolver");
const { DEFAULT_BRIDGE_PORT, startCaptureBridge } = require("./capture-bridge");
const { bundledExtensionVersion } = require("./versions");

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
const DAY = 24 * 60 * 60 * 1000;

let mainWindow;
let tray;
let captureBridge;
let captureBridgeRetryTimer;
let appClosing = false;
let appData;
let clipboardTimer;
let updater;
let lastClipboardText = "";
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
const detected = new DetectedMedia();
let downloadQueue;
let ytDlpUpdater;
let ytDlpTimer;
const mediaSource = createMediaSource({
  getBridge: () => captureBridge,
  getPreferences: () => settings.preferences,
});
const downloader = createDownloader({
  ffmpegPath,
  getDirectory: () => settings.downloadDirectory,
  getPreferences: () => settings.preferences,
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

// Read once the app is ready, since only then can it decrypt.
const settings = new Settings({
  defaultDirectory: app.getPath("downloads"),
  file: path.join(app.getPath("userData"), "settings.json"),
  safeStorage,
});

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

function extensionDirectory() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "app.asar.unpacked", "browser-extension")
    : path.resolve(__dirname, "..", "browser-extension");
}

function previewDirectory() {
  return path.join(app.getPath("temp"), "media-scout-previews");
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function finishDownload(
  descriptor,
  { filename = "", outputPath = "", reason, state },
) {
  const { pageUrl = "", title = "", url } = descriptor;
  const completed = state === "completed";
  let size = 0;
  let fingerprint = "";
  if (completed) completedDownloadPaths.add(path.resolve(outputPath));
  if (completed && outputPath && fs.existsSync(outputPath)) {
    size = fs.statSync(outputPath).size;
    fingerprint = fileFingerprint(outputPath);
    if (fingerprint && appData?.hasFingerprint(fingerprint)) {
      send("app:notice", {
        message: "This file matches a previously completed download.",
      });
    }
  }
  appData?.addHistory({
    completedAt: new Date().toISOString(),
    filename,
    fingerprint,
    id: crypto.randomUUID(),
    pageUrl,
    path: completed ? outputPath : "",
    reason: reason?.message || "",
    // What "Try again" needs.
    request: completed ? undefined : descriptor,
    size,
    sourceUrl: linksOf(descriptor).url,
    state,
    title,
  });
  send("download:finished", {
    filename,
    path: completed ? outputPath : "",
    reason: reason?.message || "",
    state,
    url,
  });
  appData?.log(
    state === "interrupted" ? "error" : "info",
    "download-finished",
    { filename, reason: reason?.code, state },
  );
  if (
    state !== "cancelled" &&
    settings.preferences.nativeNotifications &&
    Notification.isSupported()
  ) {
    new Notification({
      body: completed
        ? `${filename} was saved successfully.`
        : `${filename || title || "A file"}: ${reason?.message}`,
      title: completed ? "Download complete" : "Download failed",
    }).show();
  }
}

// yt-dlp and ffmpeg save some downloads; the browser saves the rest.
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
      Math.max(
        1,
        Math.min(6, Number(settings.preferences.concurrentDownloads) || 2),
      ),
    isHeld: () => settings.preferences.pauseOnBattery && runningOnBattery,
    onError: (error) =>
      appData?.log("error", "queued-download-failed", {
        message: error.message,
      }),
    run: runDownload,
    send,
    statePath: path.join(app.getPath("userData"), "download-queue.json"),
  });
}

function cleanupTemporaryFiles() {
  recoverableFiles.push(
    ...cleanUpTemporaryFiles([
      {
        directory: app.getPath("temp"),
        maxAge: DAY,
        matches: (name) => UNFINISHED.test(name),
      },
      {
        directory: settings.downloadDirectory,
        maxAge: 7 * DAY,
        matches: isWorkingFile,
      },
      {
        directory: previewDirectory(),
        maxAge: 7 * DAY,
        matches: (name) => /\.mp4$/.test(name) || isWorkingFile(name),
      },
    ]),
  );
}

function addDetectedMedia(media) {
  if (!detected.add(media)) return false;
  send("media:detected", media);
  return true;
}

function resolverPreferences() {
  const { authorizedDomains, maxHeight, preferH264 } = settings.preferences;
  return { authorizedDomains, maxHeight, preferH264 };
}

function resolvePage(rawUrl, overrides = {}) {
  return resolvePublicPage(rawUrl, { ...resolverPreferences(), ...overrides });
}

// Looks a link up and shows what it holds. Also answers with { playlist } for a
// link to one, for the user to pick from.
async function captureMedia(rawUrl, source = "Public page resolver") {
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
  const added = mediaFromResolved(resolved, source).filter(
    addDetectedMedia,
  ).length;
  return { added, ok: true };
}

function configureMediaSession() {
  const mediaSession = session.fromPartition(MEDIA_PARTITION);

  mediaSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const referer = detected.refererOf(details.url);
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
      settings.downloadDirectory,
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
          directory: settings.downloadDirectory,
        });
      }
      finish?.({ filename, outputPath: savePath, reason, state });
    });

    item.on("updated", (_downloadEvent, state) => {
      // Giving up on a download reports one last update after it is done.
      if (activeDownloadHandles.get(requestedUrl) !== item) return;
      send("download:progress", {
        filename,
        phase:
          state === "interrupted"
            ? "Connection lost. Reconnecting…"
            : undefined,
        receivedBytes: item.getReceivedBytes(),
        state,
        totalBytes: item.getTotalBytes(),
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
      pairingCode: settings.pairingCode,
      tokens: settings.companionTokens,
      onTokensChanged: () => settings.save(),
      approvePairing: approveCompanion,
      getAuthorizedDomains: () => settings.preferences.authorizedDomains,
      appChannel: APP_CHANNEL,
      appVersion: app.getVersion(),
      extensionVersion: () =>
        bundledExtensionVersion(extensionDirectory()).version,
    },
  );
  captureBridge.once("error", () => {
    captureBridge = null;
    if (!appClosing) {
      captureBridgeRetryTimer = setTimeout(launchCaptureBridge, 1_500);
    }
  });
}

const windowBackground = () =>
  nativeTheme.shouldUseDarkColors ? "#131316" : "#f6f6f8";

// "system" follows the Windows colour mode; the page's CSS follows this too.
function applyTheme() {
  const { theme } = settings.preferences;
  nativeTheme.themeSource = ["dark", "light"].includes(theme)
    ? theme
    : "system";
  mainWindow?.setBackgroundColor(windowBackground());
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
    backgroundColor: windowBackground(),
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
  mainWindow.setAlwaysOnTop(settings.alwaysOnTop);
  mainWindow.on("close", (event) => {
    if (!appClosing && settings.preferences.closeBehavior === "tray") {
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
    resolvePage: captureMedia,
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

// The links in some text that Media Scout can look up, such as the one in a
// share message. Long text is cut, as nothing that size is a list of links.
function supportedLinksIn(text) {
  const options = { authorizedDomains: settings.preferences.authorizedDomains };
  const links = String(text)
    .slice(0, 20_000)
    .split(/\s+/)
    .filter(
      (word) =>
        word &&
        (normalizePlaylistUrl(word) || normalizePublicPage(word, options)),
    );
  return [...new Set(links)];
}

// Offers the supported links copied anywhere, when the user chose that.
function watchClipboard() {
  clipboardTimer = setInterval(() => {
    if (settings.preferences.clipboardMode !== "watch") return;
    const value = clipboard.readText().trim();
    if (!value || value === lastClipboardText) return;
    lastClipboardText = value;
    const urls = supportedLinksIn(value);
    if (urls.length) send("clipboard:suggestion", { urls });
  }, 1_500);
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
  settings.load();
  applyTheme();
  nativeTheme.on("updated", () =>
    mainWindow?.setBackgroundColor(windowBackground()),
  );
  runningOnBattery = powerMonitor.isOnBatteryPower();
  powerMonitor.on("on-battery", () => {
    runningOnBattery = true;
    if (!settings.preferences.pauseOnBattery) return;
    batteryPause.pause(activeDownloadHandles.values());
  });
  powerMonitor.on("on-ac", () => {
    runningOnBattery = false;
    batteryPause.resume(activeDownloadHandles.values());
    downloadQueue.pump();
  });
  app.setLoginItemSettings({
    openAtLogin: settings.preferences.openAtLogin === true,
  });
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
      if (settings.preferences.autoUpdateYtDlp && ytDlpUpdater.isDue()) {
        await ytDlpUpdater.check();
      }
    };
    setTimeout(updateYtDlpIfDue, 10_000);
    ytDlpTimer = setInterval(updateYtDlpIfDue, 60 * 60 * 1000);
  }
  watchClipboard();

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
  if (
    settings.preferences.closeBehavior !== "tray" &&
    process.platform !== "darwin"
  ) {
    app.quit();
  }
});

// What the IPC handlers in ./ipc share with the rest of the main process. The
// getters read what is only set up once the app is ready.
registerIpcHandlers(ipcMain, {
  activeDownloadHandles,
  addDetectedMedia,
  appChannel: APP_CHANNEL,
  applyTheme,
  batteryPause,
  bridgePort: BRIDGE_PORT,
  captureMedia,
  children,
  completedDownloadPaths,
  defaultStartUrl: DEFAULT_START_URL,
  detected,
  extensionDirectory,
  ffmpegPath,
  launchCaptureBridge,
  mediaPartition: MEDIA_PARTITION,
  previewDirectory,
  quitForUpdate() {
    appClosing = true;
    updater.quitAndInstall(true, true);
  },
  recoverableFiles,
  settings,
  supportedLinksIn,
  get appData() {
    return appData;
  },
  get captureBridge() {
    return captureBridge;
  },
  get downloadQueue() {
    return downloadQueue;
  },
  get lastResolverError() {
    return lastResolverError;
  },
  get mainWindow() {
    return mainWindow;
  },
  get previews() {
    return previews;
  },
  get runningOnBattery() {
    return runningOnBattery;
  },
  get updater() {
    return updater;
  },
  get ytDlpUpdater() {
    return ytDlpUpdater;
  },
});

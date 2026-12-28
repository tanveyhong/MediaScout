"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { app, dialog } = require("electron");
const { parseHttpUrl } = require("../policy");

// Diagnostics, unfinished downloads, and updates of the app and of yt-dlp.
function registerMaintenanceHandlers(ipcMain, context) {
  const { recoverableFiles, settings } = context;

  // Takes an unfinished download off the list, deleting what it wrote.
  const takeRecoverable = (filePath) => {
    const index = recoverableFiles.findIndex((file) => file.path === filePath);
    if (index < 0) return null;
    const [file] = recoverableFiles.splice(index, 1);
    fs.rmSync(file.path, { force: true });
    fs.rmSync(`${file.path}.json`, { force: true });
    return file;
  };

  ipcMain.handle("diagnostics:get", () => {
    let downloadDirectoryWritable = false;
    try {
      fs.accessSync(settings.downloadDirectory, fs.constants.W_OK);
      downloadDirectoryWritable = true;
    } catch {
      downloadDirectoryWritable = false;
    }
    return context.appData.diagnosticReport({
      appVersion: app.getVersion(),
      bridgeOnline: Boolean(context.captureBridge?.listening),
      downloadDirectory: settings.downloadDirectory,
      downloadDirectoryWritable,
      electronVersion: process.versions.electron,
      ffmpegPath: path.basename(context.ffmpegPath),
      pendingProcesses: context.children.active.size,
      runningOnBattery: context.runningOnBattery,
      platform: process.platform,
      platformResolvers: "Instagram, YouTube, Bilibili, Douyin configured",
      recoverableFiles: recoverableFiles.length,
      resolverStatus: context.lastResolverError || "Ready",
      ytDlpVersion: context.ytDlpUpdater.version || "Unknown",
    });
  });

  ipcMain.handle("diagnostics:export", async () => {
    const result = await dialog.showSaveDialog(context.mainWindow, {
      defaultPath: path.join(
        app.getPath("documents"),
        `media-scout-diagnostics-${Date.now()}.json`,
      ),
      filters: [{ extensions: ["json"], name: "JSON" }],
    });
    if (result.canceled || !result.filePath) {
      return { ok: false, cancelled: true };
    }
    const report = context.appData.diagnosticReport({
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron,
      platform: process.platform,
    });
    fs.writeFileSync(result.filePath, JSON.stringify(report, null, 2), "utf8");
    return { ok: true, path: result.filePath };
  });

  ipcMain.handle("recovery:list", () =>
    recoverableFiles.map((file) => ({ ...file })),
  );

  ipcMain.handle("recovery:remove", (_event, filePath) => ({
    ok: Boolean(takeRecoverable(filePath)),
  }));

  // Starts over from the page, or failing that from the media link.
  ipcMain.handle("recovery:retry", async (_event, filePath) => {
    const file = takeRecoverable(filePath);
    if (!file) return { ok: false };
    if (file.pageUrl) {
      return context.captureMedia(file.pageUrl, "Recovered download");
    }
    const parsed = parseHttpUrl(file.sourceUrl);
    if (!parsed) {
      return { ok: false, message: "No reusable source URL was recorded." };
    }
    context.addDetectedMedia({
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

  ipcMain.handle("yt-dlp:update", () => context.ytDlpUpdater.check());

  ipcMain.handle("update:check", async () => {
    if (!app.isPackaged) {
      return {
        ok: false,
        message: "Updates are available in packaged builds.",
      };
    }
    await context.updater.checkForUpdates();
    return { ok: true };
  });

  ipcMain.handle("update:download", async () => {
    await context.updater.downloadUpdate();
    return { ok: true };
  });

  ipcMain.handle("update:install", async () => {
    if (context.downloadQueue.activeCount) {
      const { response } = await dialog.showMessageBox(context.mainWindow, {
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
    // Install silently over the current version, then reopen.
    context.quitForUpdate();
  });
}

module.exports = { registerMaintenanceHandlers };

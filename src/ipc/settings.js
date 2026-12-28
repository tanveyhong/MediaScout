"use strict";

const fs = require("node:fs");
const { app, dialog, session } = require("electron");
const { parseHttpUrl } = require("../policy");

function registerSettingsHandlers(ipcMain, context) {
  const { settings } = context;

  ipcMain.handle("navigation:validate", (_event, rawUrl) => {
    const parsed = parseHttpUrl(rawUrl);
    if (!parsed) {
      return {
        ok: false,
        message: "Enter a valid http:// or https:// address.",
      };
    }
    return { ok: true, url: parsed.href };
  });

  ipcMain.handle("app:get-config", () => ({
    alwaysOnTop: settings.alwaysOnTop,
    appChannel: context.appChannel,
    appVersion: app.getVersion(),
    bridgePort: context.bridgePort,
    downloadDirectory: settings.downloadDirectory,
    downloadRightsConfirmed: settings.rightsConfirmed,
    extensionPath: context.extensionDirectory(),
    pairingCode: settings.pairingCode,
    preferences: settings.preferences,
    startUrl: process.env.MEDIA_SCOUT_START_URL || context.defaultStartUrl,
  }));

  ipcMain.handle("settings:update-preferences", (_event, changes) => {
    const preferences = settings.updatePreferences(changes);
    app.setLoginItemSettings({ openAtLogin: preferences.openAtLogin === true });
    if (!preferences.pauseOnBattery) {
      context.batteryPause.resume(context.activeDownloadHandles.values());
    }
    context.downloadQueue.pump();
    context.applyTheme();
    return { ok: true, preferences };
  });

  ipcMain.handle("settings:confirm-download-rights", () => {
    settings.rightsConfirmed = true;
    return { ok: true };
  });

  ipcMain.handle("settings:choose-download-directory", async () => {
    const result = await dialog.showOpenDialog(context.mainWindow, {
      defaultPath: settings.downloadDirectory,
      properties: ["openDirectory", "createDirectory"],
      title: "Choose download location",
    });
    if (result.canceled || !result.filePaths[0]) {
      return { cancelled: true, ok: false };
    }
    settings.downloadDirectory = result.filePaths[0];
    settings.save();
    return { downloadDirectory: settings.downloadDirectory, ok: true };
  });

  ipcMain.handle("privacy:clear-data", async () => {
    context.appData.clearHistory();
    context.appData.clearLogs();
    context.detected.clear();
    settings.clear();
    context.applyTheme();
    fs.rmSync(context.previewDirectory(), { force: true, recursive: true });
    await session.fromPartition(context.mediaPartition).clearStorageData();
    return { ok: true };
  });
}

module.exports = { registerSettingsHandlers };

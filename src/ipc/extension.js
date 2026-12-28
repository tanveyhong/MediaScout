"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { app, clipboard, shell } = require("electron");
const { compareVersions } = require("../versions");

function bundledExtensionVersion(directory) {
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(directory, "manifest.json"), "utf8"),
    );
    return { available: true, version: String(manifest.version || "") };
  } catch {
    return { available: false, version: "" };
  }
}

// The browser companion: its folder, its connection and its pairing.
function registerExtensionHandlers(ipcMain, context) {
  ipcMain.handle("extension:copy-path", () => {
    clipboard.writeText(context.extensionDirectory());
    return { ok: true };
  });

  ipcMain.handle("extension:show-folder", () => {
    const extensionPath = context.extensionDirectory();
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
    const bridge = context.captureBridge;
    if (!bridge?.listening) {
      return {
        ok: false,
        message: "The browser companion bridge is unavailable.",
      };
    }
    if (!bridge.isPaired()) {
      return {
        ok: false,
        message: "Pair the browser companion before forcing a refresh.",
      };
    }
    bridge.enqueueCommand({ createdAt: Date.now(), type: "capture-active" });
    context.appData?.log("info", "force-refresh-requested");
    return { ok: true };
  });

  ipcMain.handle("extension:status", () => {
    const bridge = context.captureBridge;
    const bundled = bundledExtensionVersion(context.extensionDirectory());
    // Extensions from before 0.7.12 do not report their version.
    const outdatedVersion = bridge
      ?.extensionVersions()
      .find((version) => compareVersions(version || 0, bundled.version) < 0);
    return {
      appChannel: context.appChannel,
      appVersion: app.getVersion(),
      bridgeOnline: Boolean(bridge?.listening),
      connected: Boolean(bridge?.isPaired()),
      extensionAvailable: bundled.available,
      extensionOutdated: outdatedVersion !== undefined,
      extensionVersion: outdatedVersion || "",
      manifestVersion: bundled.version,
      ok: true,
    };
  });

  ipcMain.handle("extension:reset-pairing", () => {
    context.settings.resetPairing();
    context.captureBridge?.shutdown();
    context.launchCaptureBridge();
    return { ok: true };
  });
}

module.exports = { registerExtensionHandlers };

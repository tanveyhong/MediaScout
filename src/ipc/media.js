"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { app, clipboard, dialog } = require("electron");
const { mapLimit } = require("../concurrency");

const NOT_DETECTED = "This link is not an approved detected media request.";

// Looking links up, and what can be done with what was found before saving it.
function registerMediaHandlers(ipcMain, context) {
  const { detected } = context;

  ipcMain.handle("page:resolve", (_event, rawUrl) =>
    context.captureMedia(rawUrl),
  );

  ipcMain.handle("capture:batch", async (_event, values) => {
    const urls = [...new Set(Array.isArray(values) ? values : [])].slice(0, 50);
    const results = await mapLimit(urls, 4, async (url) => {
      try {
        return { url, ...(await context.captureMedia(url, "Batch capture")) };
      } catch (error) {
        context.appData.log("error", "batch-resolve-failed", {
          message: error.message,
          url,
        });
        return { ok: false, reason: "Resolver failed.", url };
      }
    });
    return { ok: true, results };
  });

  // The copied text, and which of its links Media Scout can look up.
  ipcMain.handle("clipboard:read", () => {
    const text = clipboard.readText().trim().slice(0, 20_000);
    return { text, supported: context.supportedLinksIn(text) };
  });

  ipcMain.handle("media:copy", (_event, url) => {
    const approved = detected.approved(url);
    if (!approved) return { ok: false, message: NOT_DETECTED };
    clipboard.writeText(approved);
    return { ok: true };
  });

  ipcMain.handle(
    "media:compatible-preview",
    async (_event, url, audioUrl = "") => {
      const video = detected.approved(url);
      if (!video) {
        return {
          ok: false,
          message: "This is not an approved detected media request.",
        };
      }
      const audio = audioUrl ? detected.approved(audioUrl) : "";
      if (audioUrl && !audio) {
        return {
          ok: false,
          message: "The detected audio track is unavailable.",
        };
      }
      return context.previews.convert(video, audio, (source) =>
        detected.refererOf(source),
      );
    },
  );

  ipcMain.handle("media:open-browser", (_event, url) => {
    const approved = detected.approved(url);
    if (!approved) return { ok: false, message: NOT_DETECTED };
    if (!context.captureBridge) {
      return { ok: false, message: "The browser bridge is unavailable." };
    }
    context.captureBridge.enqueueCommand({
      createdAt: Date.now(),
      type: "open-media",
      url: approved,
    });
    return { ok: true };
  });

  ipcMain.handle("media:clear", () => {
    detected.clear();
    return { ok: true };
  });

  ipcMain.handle("media:export-metadata", async (_event, entries) => {
    const safeEntries = (Array.isArray(entries) ? entries : [])
      .filter((entry) => detected.approved(entry?.url))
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
    const result = await dialog.showSaveDialog(context.mainWindow, {
      defaultPath: path.join(
        app.getPath("documents"),
        `media-scout-captures-${Date.now()}.json`,
      ),
      filters: [{ extensions: ["json"], name: "JSON" }],
    });
    if (result.canceled || !result.filePath) {
      return { ok: false, cancelled: true };
    }
    fs.writeFileSync(result.filePath, JSON.stringify(safeEntries, null, 2));
    return { ok: true, path: result.filePath };
  });
}

module.exports = { registerMediaHandlers };

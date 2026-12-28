"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { shell } = require("electron");
const { cancelChild } = require("../child-tree");
const { normalizePublicPage } = require("../page-resolver");
const { classifyMedia, parseHttpUrl } = require("../policy");

const YOUTUBE_HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com"];

// How a download is saved: by yt-dlp, by ffmpeg, or by the browser.
function downloadType({ audioUrl, pageUrl, url }, isHls = () => false) {
  if (YOUTUBE_HOSTS.includes(parseHttpUrl(pageUrl)?.hostname)) {
    return "youtube";
  }
  if (audioUrl) return "merge";
  return classifyMedia(url).isHls || isHls(url) ? "hls" : "direct";
}

const validHeight = (value) =>
  Number.isInteger(value) && value > 0 && value < 10_000 ? value : 0;

// A browser download, or the process saving one.
function cancelActive(handle) {
  if (typeof handle.cancel === "function") handle.cancel();
  else if (typeof handle.kill === "function") cancelChild(handle);
}

function registerDownloadHandlers(ipcMain, context) {
  const { activeDownloadHandles, batteryPause, detected, settings } = context;

  // Only a download that finished here may be opened or shown.
  const completedFile = (filePath) => {
    if (typeof filePath !== "string") return "";
    const resolved = path.resolve(filePath);
    return context.completedDownloadPaths.has(resolved) &&
      fs.existsSync(resolved)
      ? resolved
      : "";
  };

  ipcMain.handle("media:download", (_event, request = {}) => {
    const links = {};
    for (const [name, message] of [
      ["url", "This link is not an approved detected media request."],
      ["audioUrl", "The detected audio track is unavailable."],
      ["subtitleUrl", "The detected subtitle is unavailable."],
    ]) {
      links[name] = "";
      if (!request[name] && name !== "url") continue;
      links[name] = detected.approved(request[name]);
      if (!links[name]) return { ok: false, message };
    }
    if (!settings.rightsConfirmed) return { ok: false, needsPermission: true };

    const pageUrl = parseHttpUrl(request.pageUrl)?.href || "";
    const audioOnly = request.audioOnly === true;
    const { auto, code } = request.subtitle || {};
    // Tells saving the sound of a video apart from saving the video.
    const id = new URL(links.url);
    if (audioOnly) id.hash = "audio";
    return context.downloadQueue.enqueue({
      audioOnly,
      height: validHeight(request.height),
      links,
      pageUrl,
      subtitle: /^[a-z][\w-]*$/i.test(code || "")
        ? { auto: auto === true, code }
        : undefined,
      title: String(request.title || ""),
      type: downloadType({ ...links, pageUrl }, (url) => detected.isHls(url)),
      url: id.href,
    });
  });

  ipcMain.handle("playlist:download", (_event, request = {}) => {
    if (!settings.rightsConfirmed) return { ok: false, needsPermission: true };
    const audioOnly = request.audioOnly === true;
    const entries = Array.isArray(request.entries) ? request.entries : [];
    const added = context.downloadQueue.enqueueAll(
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

  ipcMain.handle("media:cancel", (_event, url) => {
    const parsed = parseHttpUrl(url);
    if (!parsed) return { ok: false };
    if (context.downloadQueue.cancelWaiting(parsed.href)) return { ok: true };
    const handle = activeDownloadHandles.get(parsed.href);
    if (!handle) return { ok: false, message: "Download is no longer active." };
    cancelActive(handle);
    return { ok: true };
  });

  ipcMain.handle("downloads:cancel-all", () => {
    context.downloadQueue.cancelAllWaiting();
    for (const handle of [...activeDownloadHandles.values()]) {
      cancelActive(handle);
    }
    return { ok: true };
  });

  ipcMain.handle("media:toggle-pause", (_event, url) => {
    const parsed = parseHttpUrl(url);
    const handle = parsed ? activeDownloadHandles.get(parsed.href) : null;
    if (!handle || typeof handle.pause !== "function") {
      return {
        ok: false,
        message:
          "Pause is unavailable while media is being merged or converted.",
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

  ipcMain.handle("downloads:list", () => context.downloadQueue.list());

  ipcMain.handle("downloads:reorder", (_event, jobId, direction) => ({
    ok: context.downloadQueue.move(jobId, direction),
  }));

  ipcMain.handle("history:list", () => context.appData.getHistory());

  ipcMain.handle("history:clear", () => {
    context.appData.clearHistory();
    return { ok: true };
  });

  ipcMain.handle("history:retry", (_event, id) => {
    if (!settings.rightsConfirmed) {
      return { message: "Save one item first to confirm rights.", ok: false };
    }
    const request = context.appData
      .getHistory()
      .find((entry) => entry.id === id)?.request;
    if (!parseHttpUrl(request?.url)) return { ok: false };
    return context.downloadQueue.enqueue(request, { stale: true });
  });

  ipcMain.handle("file:show", (_event, filePath) => {
    const file = completedFile(filePath);
    if (!file) {
      return {
        ok: false,
        message: "This file is not a completed Media Scout download.",
      };
    }
    shell.showItemInFolder(file);
    return { ok: true };
  });

  ipcMain.handle("file:open", async (_event, filePath) => {
    const file = completedFile(filePath);
    if (!file) return { ok: false, message: "This file is unavailable." };
    const message = await shell.openPath(file);
    return message ? { ok: false, message } : { ok: true };
  });
}

module.exports = { downloadType, registerDownloadHandlers };

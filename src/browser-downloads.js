"use strict";

const path = require("node:path");
const { resumeWhenInterrupted } = require("./download-item");
const { directFailureReason, failureReason } = require("./failure-reason");
const { availablePath } = require("./filenames");
const { USER_AGENT } = require("./media-headers");

// Downloads that the browser engine saves, in the app's own session: the ones
// yt-dlp and ffmpeg do not take. Also sends the referer that detected media
// needs. `handles` is shared with the queue, which pauses and cancels them.
function createBrowserDownloads({
  detected,
  downloader,
  handles,
  isClosing,
  mediaSession,
  send,
  settings,
}) {
  // What each download was asked for, and what to call once it ends, by the
  // address it was requested under.
  const pendingMetadata = new Map();
  const pendingResolvers = new Map();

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
    const metadata = pendingMetadata.get(startUrl) || {};
    const requestedUrl = metadata.url || startUrl;
    handles.set(requestedUrl, item);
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
      handles.delete(requestedUrl);
      pendingMetadata.delete(startUrl);
      const finish = pendingResolvers.get(startUrl);
      pendingResolvers.delete(startUrl);
      let reason;
      if (isWebPage) reason = failureReason("HTTP Error 404");
      else if (state === "interrupted" && !isClosing()) {
        reason = await directFailureReason(startUrl, {
          bytesLeft,
          directory: settings.downloadDirectory,
        });
      }
      finish?.({ filename, outputPath: savePath, reason, state });
    });

    item.on("updated", (_downloadEvent, state) => {
      // Giving up on a download reports one last update after it is done.
      if (handles.get(requestedUrl) !== item) return;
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

  return {
    // Resolves with { filename, outputPath, reason, state } once it ends.
    save(requestUrl, descriptor) {
      return new Promise((resolve) => {
        pendingMetadata.set(requestUrl, descriptor);
        pendingResolvers.set(requestUrl, resolve);
        mediaSession.downloadURL(requestUrl);
      });
    },
  };
}

module.exports = { createBrowserDownloads };

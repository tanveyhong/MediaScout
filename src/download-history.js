"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { linksOf } = require("./fresh-links");
const { fileFingerprint } = require("./temporary-files");

// Records how each download ended: in the history, in the window, in the log,
// and in a notification when the user wants one.
function createDownloadFinisher({
  appData,
  completedPaths,
  notify,
  preferences,
  send,
}) {
  return function finishDownload(
    descriptor,
    { filename = "", outputPath = "", reason, state },
  ) {
    const { pageUrl = "", title = "", url } = descriptor;
    const completed = state === "completed";
    const history = appData();
    let size = 0;
    let fingerprint = "";
    if (completed) completedPaths.add(path.resolve(outputPath));
    if (completed && outputPath && fs.existsSync(outputPath)) {
      size = fs.statSync(outputPath).size;
      fingerprint = fileFingerprint(outputPath);
      if (fingerprint && history?.hasFingerprint(fingerprint)) {
        send("app:notice", {
          message: "This file matches a previously completed download.",
        });
      }
    }
    history?.addHistory({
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
    history?.log(
      state === "interrupted" ? "error" : "info",
      "download-finished",
      { filename, reason: reason?.code, state },
    );
    if (state !== "cancelled" && preferences().nativeNotifications) {
      notify({
        body: completed
          ? `${filename} was saved successfully.`
          : `${filename || title || "A file"}: ${reason?.message}`,
        title: completed ? "Download complete" : "Download failed",
      });
    }
  };
}

module.exports = { createDownloadFinisher };

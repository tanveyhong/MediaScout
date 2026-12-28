"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const UNFINISHED = /\.working(?:\.(?:mp3|mp4))?$/;

// Deletes what each target's `matches` accepts once it is older than `maxAge`.
// Unfinished downloads that are newer are kept, and listed so they can be
// retried or removed. A `.json` beside one holds what it was a download of.
function cleanUpTemporaryFiles(targets, now = Date.now()) {
  const recoverable = [];
  for (const { directory, matches, maxAge } of targets) {
    if (!directory || !fs.existsSync(directory)) continue;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !matches(entry.name)) continue;
      const filePath = path.join(directory, entry.name);
      try {
        const stats = fs.statSync(filePath);
        if (now - stats.mtimeMs > maxAge) {
          fs.rmSync(filePath, { force: true });
          fs.rmSync(`${filePath}.json`, { force: true });
        } else if (UNFINISHED.test(entry.name)) {
          let metadata = {};
          try {
            metadata = JSON.parse(fs.readFileSync(`${filePath}.json`, "utf8"));
          } catch {
            metadata = {};
          }
          recoverable.push({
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
  return recoverable;
}

// Tells a file saved twice apart from a different one, from its size and its
// first and last 256 KB. Empty when the file cannot be read.
function fileFingerprint(filePath) {
  try {
    const { size } = fs.statSync(filePath);
    const sampleSize = Math.min(size, 256 * 1024);
    const first = Buffer.alloc(sampleSize);
    const last = Buffer.alloc(sampleSize);
    const handle = fs.openSync(filePath, "r");
    try {
      fs.readSync(handle, first, 0, sampleSize, 0);
      fs.readSync(handle, last, 0, sampleSize, Math.max(0, size - sampleSize));
    } finally {
      fs.closeSync(handle);
    }
    return crypto
      .createHash("sha256")
      .update(String(size))
      .update(first)
      .update(last)
      .digest("hex");
  } catch {
    return "";
  }
}

module.exports = { cleanUpTemporaryFiles, fileFingerprint, UNFINISHED };

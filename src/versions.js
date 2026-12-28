"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Negative when left is older, positive when it is newer.
function compareVersions(left, right) {
  const a = String(left).split(".").map(Number);
  const b = String(right).split(".").map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] || 0) - (b[index] || 0);
    if (difference) return difference;
  }
  return 0;
}

// The version of the browser extension in a folder, from its manifest.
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

module.exports = { bundledExtensionVersion, compareVersions };

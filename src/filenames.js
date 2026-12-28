"use strict";

const fs = require("node:fs");
const path = require("node:path");

const FALLBACK_TITLE = "Media Scout media";

function platformName(pageUrl) {
  try {
    return new URL(pageUrl).hostname.replace(/^www\./, "").split(".")[0];
  } catch {
    return "media";
  }
}

function downloadFilename({ extension, pageUrl, template, title }) {
  const rendered = String(template || "{title}")
    .replaceAll("{title}", title || FALLBACK_TITLE)
    .replaceAll("{platform}", platformName(pageUrl))
    .replaceAll("{creator}", "unknown")
    .replaceAll("{date}", new Date().toISOString().slice(0, 10));
  const safeTitle = rendered
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
  return `${safeTitle || FALLBACK_TITLE}${extension}`;
}

// Adds " (1)", " (2)" and so on until the name is free.
function availablePath(directory, filename) {
  const { base, ext, name } = path.parse(path.basename(filename));
  let candidate = path.join(directory, base);
  for (let suffix = 1; fs.existsSync(candidate); suffix += 1) {
    candidate = path.join(directory, `${name} (${suffix})${ext}`);
  }
  return candidate;
}

module.exports = { availablePath, downloadFilename };

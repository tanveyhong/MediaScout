"use strict";

const DIRECT_MEDIA_EXTENSIONS = Object.freeze([
  ".m3u8",
  ".mp4",
  ".webm",
  ".mov",
  ".m4v",
  ".mp3",
  ".m4a",
  ".aac",
  ".wav",
  ".ogg",
  ".oga",
  ".opus",
  ".flac",
]);

const MEDIA_MIME_PREFIXES = Object.freeze(["video/", "audio/"]);
const EXCLUDED_MIME_TYPES = Object.freeze([
  "video/mp2t",
  "application/dash+xml",
]);
const HLS_MIME_TYPES = Object.freeze([
  "application/vnd.apple.mpegurl",
  "application/x-mpegurl",
]);

function parseHttpUrl(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      return null;
    return parsed;
  } catch {
    return null;
  }
}

function isAudioUrl(url) {
  const parsed = parseHttpUrl(url);
  return Boolean(
    parsed && /\.(?:aac|flac|m4a|mp3|oga|ogg|opus|wav)$/i.test(parsed.pathname),
  );
}

function extensionFromPath(pathname) {
  const lower = String(pathname || "").toLowerCase();
  return (
    DIRECT_MEDIA_EXTENSIONS.find((extension) => lower.endsWith(extension)) || ""
  );
}

function normalizeMime(contentType) {
  return String(contentType || "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
}

function classifyMedia(url, contentType = "") {
  const parsed = parseHttpUrl(url);
  if (!parsed)
    return { allowed: false, reason: "Only HTTP(S) URLs are supported." };
  if (
    parsed.searchParams.has("bytestart") ||
    parsed.searchParams.has("byteend")
  ) {
    return {
      allowed: false,
      reason:
        "This URL is a partial byte-range fragment, not a complete media file.",
    };
  }

  const mime = normalizeMime(contentType);
  if (EXCLUDED_MIME_TYPES.includes(mime)) {
    return {
      allowed: false,
      reason:
        "Playlist, segmented, and adaptive-stream formats are not supported.",
    };
  }

  const extension = extensionFromPath(parsed.pathname);
  const hls = extension === ".m3u8" || HLS_MIME_TYPES.includes(mime);
  const directMime = MEDIA_MIME_PREFIXES.some((prefix) =>
    mime.startsWith(prefix),
  );
  if (!extension && !directMime && !hls) {
    return {
      allowed: false,
      reason: "The response is not a direct media file.",
    };
  }

  return {
    allowed: true,
    hostname: parsed.hostname,
    extension: hls ? ".m3u8" : extension,
    isHls: hls,
    mime: mime || (hls ? "application/vnd.apple.mpegurl" : "unknown"),
    url: parsed.href,
  };
}

// Always gives one, also for a media link that says nothing about its type.
function displayMime(url, { mime } = {}) {
  if (mime && mime !== "unknown") return mime;
  return isAudioUrl(url) ? "audio/unknown" : "video/unknown";
}

module.exports = {
  DIRECT_MEDIA_EXTENSIONS,
  classifyMedia,
  displayMime,
  isAudioUrl,
  normalizeMime,
  parseHttpUrl,
};

"use strict";

const fs = require("node:fs/promises");

// Checked in order, because messages overlap: YouTube's bot check, for example,
// also asks the user to sign in.
const REASONS = [
  [
    "disk-full",
    /no space left|not enough space|ENOSPC|Errno 28\b/i,
    "There isn't enough disk space.",
  ],
  [
    "folder",
    /ENOENT|EACCES|EPERM|EROFS|Errno 13\b|permission denied/i,
    "The download folder is missing or can't be written to.",
  ],
  [
    "region",
    /available in your (?:country|location|region)|geo.?restrict/i,
    "This video isn't available in your region.",
  ],
  [
    "rate-limited",
    /not a bot|too many requests|HTTP Error 429|rate.?limit/i,
    "The site is limiting requests. Wait a while, then try again.",
  ],
  [
    "upcoming",
    /premieres in|live event will begin/i,
    "This video hasn't started yet.",
  ],
  [
    "login",
    /private video|members[- ]only|join this channel|log ?in |login required|sign in to|account is private/i,
    "This video is private or needs a login.",
  ],
  ["drm", /\bDRM\b/, "This video is copy-protected, so it can't be saved."],
  [
    "gone",
    /video (?:is )?(?:unavailable|not available|private)|has been (?:removed|deleted)|no longer available|does not exist/i,
    "This video was removed or isn't available.",
  ],
  [
    "expired",
    /\b(?:403 Forbidden|404 Not Found|410 Gone)\b|HTTP Error (?:401|403|404|410)\b/i,
    "The link expired. Open the page again to get a new one.",
  ],
  [
    "network",
    /getaddrinfo|ENOTFOUND|ECONN|ETIMEDOUT|timed out|timeout|connection (?:refused|reset|aborted)|network is unreachable|failed to resolve|fetch failed|Error number -10\d{3}|Server returned 5|HTTP Error 5\d\d/i,
    "The connection failed. Check your internet, then try again.",
  ],
  [
    "outdated",
    /unsupported url|unable to extract|nsig|signature extraction/i,
    "The site changed. Update the video extractor in Diagnostics.",
  ],
];

function failureReason(output) {
  const found = REASONS.find(([, pattern]) => pattern.test(output || ""));
  return found
    ? { code: found[0], message: found[2] }
    : { code: "unknown", message: "The download stopped unexpectedly." };
}

// The same, for looking a page up rather than downloading from it.
function pageFailureReason(output, fallback) {
  const { code, message } = failureReason(output);
  if (code === "expired") {
    return "The page wasn't found, or the site refused to show it.";
  }
  return code === "unknown" ? fallback : message;
}

// Chromium does not say why a download failed, so this finds out by asking for
// the first byte again.
async function directFailureReason(
  url,
  { bytesLeft, directory, fetchImpl = fetch },
) {
  try {
    const { bavail, bsize } = await fs.statfs(directory);
    if (bavail * bsize < Math.max(bytesLeft, 1)) return failureReason("ENOSPC");
  } catch (error) {
    return failureReason(error.message);
  }
  try {
    const response = await fetchImpl(url, {
      headers: { Range: "bytes=0-0" },
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    return failureReason(response.ok ? "" : `HTTP Error ${response.status}`);
  } catch {
    return failureReason("fetch failed");
  }
}

module.exports = { directFailureReason, failureReason, pageFailureReason };

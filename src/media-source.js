"use strict";

const { once } = require("node:events");
const path = require("node:path");
const { needsBoundedRanges } = require("./media-headers");
const { RateLimiter } = require("./rate-limit");

// Gives the URLs to read media from: the originals, or the capture bridge's
// local proxy when it has to add a Referer, bound the ranges or limit the speed.
function createMediaSource({ getBridge, getPreferences }) {
  return async function mediaSource(
    urls,
    referer = "",
    { byBrowser = false, limited = true } = {},
  ) {
    const speedLimit = limited ? Number(getPreferences().speedLimitKbps) : 0;
    // Chromium drops a Referer set on a download; ffmpeg can send its own.
    const needsProxy =
      speedLimit > 0 || (byBrowser ? referer : needsBoundedRanges(referer));
    let bridge = getBridge();
    if (!needsProxy || !bridge) return urls;
    if (!bridge.listening) {
      await once(bridge, "listening").catch(() => {});
      bridge = getBridge();
      if (!bridge?.listening) return urls;
    }
    const limiter = speedLimit > 0 ? new RateLimiter(speedLimit) : null;
    return urls.map((url) =>
      bridge.proxyMedia(
        url,
        referer,
        path.basename(new URL(url).pathname) || "video.mp4",
        limiter,
      ),
    );
  };
}

module.exports = { createMediaSource };

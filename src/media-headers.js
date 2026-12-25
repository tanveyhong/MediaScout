"use strict";

const { parseHttpUrl } = require("./policy");

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";

// Sites whose media servers can refuse a request that lacks the page Referer.
const REFERER_HOSTS = /(?:^|\.)(?:bilibili|douyin|instagram|youtube)\.com$/i;

// Bilibili's CDN answers 403 to a request with no Range or an open-ended one
// (`bytes=0-`, which is what ffmpeg and Chromium send).
function needsBoundedRanges(pageUrl) {
  const page = parseHttpUrl(pageUrl);
  return Boolean(page) && /(?:^|\.)bilibili\.com$/i.test(page.hostname);
}

function refererFor(pageUrl, hasSeparateAudio = false) {
  const page = parseHttpUrl(pageUrl);
  if (!page) return "";
  return hasSeparateAudio || REFERER_HOSTS.test(page.hostname) ? page.href : "";
}

function ffmpegInput(url, referer = "") {
  return [
    ...(referer ? ["-user_agent", USER_AGENT, "-referer", referer] : []),
    "-i",
    url,
  ];
}

module.exports = { ffmpegInput, needsBoundedRanges, refererFor, USER_AGENT };

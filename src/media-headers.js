"use strict";

const { parseHttpUrl } = require("./policy");

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";

// Sites whose media servers can refuse a request that lacks the page Referer.
const REFERER_HOSTS = /(?:^|\.)(?:bilibili|douyin|instagram|youtube)\.com$/i;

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

module.exports = { ffmpegInput, refererFor, USER_AGENT };

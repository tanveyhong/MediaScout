"use strict";

const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  directFailureReason,
  failureReason,
  pageFailureReason,
} = require("../src/failure-reason");

test("recognizes what yt-dlp and ffmpeg report", () => {
  for (const [output, code] of [
    ["ERROR: unable to write data: [Errno 28] No space left", "disk-full"],
    ["Error: ENOENT: no such file or directory, open 'D:\\x'", "folder"],
    [
      "Video unavailable. The uploader has not made this video available in your country",
      "region",
    ],
    ["Sign in to confirm you’re not a bot. Use --cookies", "rate-limited"],
    ["Sign in to confirm your age", "login"],
    ["Private video. Sign in if you've been granted access", "login"],
    ["ERROR: [youtube] x: Video unavailable", "gone"],
    ["Error opening input: Server returned 403 Forbidden", "expired"],
    ["unable to download video data: HTTP Error 403: Forbidden", "expired"],
    ["Failed to resolve hostname cdn.example: Error -11001", "network"],
    ["Server returned 5XX Server Error reply", "network"],
    ["Conversion failed!", "unknown"],
    ["", "unknown"],
  ]) {
    assert.equal(failureReason(output).code, code, output);
  }
});

test("describes a page rather than a link when looking one up", () => {
  assert.match(pageFailureReason("HTTP Error 404: Not Found"), /page/);
  assert.equal(pageFailureReason("Odd", "Fallback."), "Fallback.");
});

test("finds out why a direct download failed", async () => {
  const reason = async (answer, options = {}) => {
    const { code } = await directFailureReason("https://cdn.example/a.mp4", {
      bytesLeft: 1,
      directory: os.tmpdir(),
      fetchImpl: async () => answer(),
      ...options,
    });
    return code;
  };
  const status = (code) => () => new Response(null, { status: code });
  assert.equal(await reason(status(403)), "expired");
  assert.equal(await reason(status(503)), "network");
  assert.equal(await reason(status(200)), "unknown");
  const offline = () => {
    throw new TypeError("fetch failed");
  };
  assert.equal(await reason(offline), "network");
  assert.equal(await reason(status(200), { bytesLeft: 1e18 }), "disk-full");
  const missing = path.join(os.tmpdir(), "not-here", "at-all");
  assert.equal(await reason(status(200), { directory: missing }), "folder");
});

"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { downloadType } = require("../src/ipc/downloads");

test("saves YouTube with yt-dlp, separate audio with ffmpeg, the rest directly", () => {
  const page = "https://www.youtube.com/watch?v=QQlFFcxJzwI";
  const url = "https://cdn.example/v.mp4";
  assert.equal(downloadType({ pageUrl: page, url }), "youtube");
  assert.equal(
    downloadType({ audioUrl: "https://cdn.example/a.m4a", url }),
    "merge",
  );
  assert.equal(downloadType({ url: "https://cdn.example/live.m3u8" }), "hls");
  assert.equal(
    downloadType({ url }, (link) => link === url),
    "hls",
    "a playlist found by its content type",
  );
  assert.equal(downloadType({ pageUrl: "", url }), "direct");
});

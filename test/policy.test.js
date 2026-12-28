"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { classifyMedia, displayMime, parseHttpUrl } = require("../src/policy");

test("accepts direct HTTP media without provider exclusion rules", () => {
  const result = classifyMedia("https://media.example/video.mp4", "video/mp4");
  assert.equal(result.allowed, true);
  assert.equal(result.hostname, "media.example");
});

test("accepts sb-cd direct video download URLs", () => {
  const result = classifyMedia(
    "https://vdownload-21.sb-cd.com/1/7/1762161-320p.mp4?secure=aXUY-uTuaLQRykVkjjkL5Q,1786199321&m=21&d=2&_tid=1762161",
  );
  assert.equal(result.allowed, true);
  assert.equal(result.extension, ".mp4");
  assert.equal(result.hostname, "vdownload-21.sb-cd.com");
});

test("rejects non-HTTP and individual transport stream segments", () => {
  assert.equal(parseHttpUrl("file:///tmp/video.mp4"), null);
  assert.equal(
    classifyMedia("https://media.example/segment.ts", "video/mp2t").allowed,
    false,
  );
});

test("accepts HLS playlists by extension or MIME type", () => {
  const byExtension = classifyMedia("https://media.example/stream.m3u8");
  assert.equal(byExtension.allowed, true);
  assert.equal(byExtension.extension, ".m3u8");
  assert.equal(byExtension.isHls, true);

  const byMime = classifyMedia(
    "https://media.example/playback?id=123",
    "application/vnd.apple.mpegurl; charset=utf-8",
  );
  assert.equal(byMime.allowed, true);
  assert.equal(byMime.extension, ".m3u8");
  assert.equal(byMime.isHls, true);
});

test("accepts signed multi-variant HLS CDN URLs", () => {
  const result = classifyMedia(
    "https://vs42.userscontent.net/uls2/,572/1106/1149e97378ea78cc7737473d66024a97.mp4,572/1106/c8467d734cfffc8a70ad0219641cce1b.mp4,572/1106/6eacef99d5ef9ec532d7c347d937hd4b.mp4,.urlset/master.m3u8?seclink=token&sectime=1794647546",
  );
  assert.equal(result.allowed, true);
  assert.equal(result.extension, ".m3u8");
  assert.equal(result.isHls, true);
});

test("gives a type to media links that say nothing about theirs", () => {
  // Links like YouTube's are no plain media files, so they have no MIME type.
  const url = "https://cdn.example/videoplayback?id=1";
  assert.equal(classifyMedia(url).mime, undefined);
  assert.equal(displayMime(url, classifyMedia(url)), "video/unknown");
  assert.equal(displayMime("https://cdn.example/a.mp3"), "audio/unknown");
  assert.equal(displayMime(url, { mime: "video/webm" }), "video/webm");
});

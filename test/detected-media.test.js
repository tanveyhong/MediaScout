"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  DetectedMedia,
  detectionKey,
  mediaFromResolved,
} = require("../src/detected-media");

test("tells finds apart by link, or by page for YouTube and resolved pages", () => {
  assert.equal(
    detectionKey({ url: "https://CDN.example/a.mp4?sig=1" }),
    "cdn.example/a.mp4",
  );
  assert.equal(
    detectionKey({
      pageUrl: "https://www.youtube.com/watch?v=QQlFFcxJzwI",
      url: "https://rr1.googlevideo.com/videoplayback?id=1",
    }),
    "page:https://www.youtube.com/watch?v=QQlFFcxJzwI",
  );
  assert.equal(
    detectionKey({
      pageUrl: "https://www.douyin.com/video/1",
      source: "Public page resolver",
      url: "https://aweme.snssdk.com/aweme/v1/play/?video_id=v",
    }),
    "page:https://www.douyin.com/video/1",
  );
  // A post can hold several videos.
  assert.equal(
    detectionKey({
      pageUrl: "https://www.instagram.com/p/Abc/",
      source: "Public page resolver",
      url: "https://cdn.example/two.mp4",
    }),
    "page:www.instagram.com/p/Abc/:cdn.example/two.mp4",
  );
});

test("approves every link of a find, once", () => {
  const detected = new DetectedMedia();
  const media = {
    analysis: { audioUrl: "https://cdn.example/audio.m4a" },
    pageUrl: "https://www.bilibili.com/video/BV1",
    subtitles: [{ url: "https://cdn.example/en.vtt" }],
    url: "https://cdn.example/video.mp4",
    variants: [{ url: "https://cdn.example/720.mp4" }],
  };
  assert.equal(detected.add(media), true);
  assert.equal(detected.add({ ...media }), false);
  for (const url of [
    "https://cdn.example/video.mp4",
    "https://cdn.example/audio.m4a",
    "https://cdn.example/en.vtt",
    "https://cdn.example/720.mp4",
  ]) {
    assert.equal(detected.approved(url), url);
  }
  assert.equal(detected.approved("https://cdn.example/other.mp4"), "");
  assert.equal(detected.approved("not a link"), "");
  assert.equal(
    detected.refererOf("https://cdn.example/720.mp4"),
    "https://www.bilibili.com/video/BV1",
  );
  assert.equal(detected.refererOf("https://cdn.example/en.vtt"), undefined);
});

test("remembers HLS playlists, and forgets everything when cleared", () => {
  const detected = new DetectedMedia();
  detected.add({ extension: ".m3u8", url: "https://cdn.example/live" });
  detected.add({
    mime: "application/x-mpegurl",
    url: "https://cdn.example/other",
  });
  assert.equal(detected.isHls("https://cdn.example/live"), true);
  assert.equal(detected.isHls("https://cdn.example/other"), true);
  detected.clear();
  assert.equal(detected.isHls("https://cdn.example/live"), false);
  assert.equal(detected.approved("https://cdn.example/live"), "");
  assert.equal(detected.add({ url: "https://cdn.example/live" }), true);
});

test("turns a resolved page into the media it shows", () => {
  const at = new Date("2026-12-28T00:00:00Z");
  const [media] = mediaFromResolved(
    {
      analysis: { audioSourceUrl: "https://cdn.example/a.m4a", height: 720 },
      candidates: ["https://cdn.example/v.mp4", "not a link"],
      candidateSizes: { "https://cdn.example/v.mp4": 42 },
      ok: true,
      pageUrl: "https://www.youtube.com/watch?v=QQlFFcxJzwI",
      thumbnail: "https://img.example/t.jpg",
      title: "A video",
    },
    "Batch capture",
    at,
  );
  assert.deepEqual(media, {
    allowed: true,
    analysis: { audioUrl: "https://cdn.example/a.m4a", height: 720 },
    detectedAt: at.toISOString(),
    extension: ".mp4",
    hostname: "cdn.example",
    mime: "video/unknown",
    pageHost: "www.youtube.com",
    pageUrl: "https://www.youtube.com/watch?v=QQlFFcxJzwI",
    size: 42,
    source: "Batch capture",
    subtitles: [],
    thumbnail: "https://img.example/t.jpg",
    title: "A video",
    variants: [],
    url: "https://cdn.example/v.mp4",
  });
});

test("keeps only media files from providers that may point at anything", () => {
  const resolved = {
    candidates: [
      "https://site.example/page.html",
      "https://site.example/a.mp4",
    ],
    ok: true,
    pageUrl: "https://site.example/",
    provider: "authorized-domain",
  };
  assert.deepEqual(
    mediaFromResolved(resolved, "Batch capture").map(({ url }) => url),
    ["https://site.example/a.mp4"],
  );
  // A site's own resolver vouches for links without an extension.
  const douyin = mediaFromResolved(
    {
      candidates: ["https://aweme.snssdk.com/aweme/v1/play/?video_id=v"],
      candidateTypes: {
        "https://aweme.snssdk.com/aweme/v1/play/?video_id=v": "video/mp4",
      },
      ok: true,
      pageUrl: "https://www.douyin.com/video/1",
      provider: "douyin",
    },
    "Batch capture",
  );
  assert.equal(douyin.length, 1);
  assert.equal(douyin[0].extension, ".mp4");
});

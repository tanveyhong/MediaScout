"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { withFreshLinks } = require("../src/fresh-links");

const CDN = "https://cdn.example";
const job = (more) => ({
  height: 720,
  pageUrl: "https://site.example/p/1",
  type: "merge",
  url: `${CDN}/720.m4s?sig=old`,
  ...more,
});
const page = (more) => async () => ({
  ok: true,
  provider: "built-in",
  ...more,
});

test("picks the same file from the page, with its new signature", async () => {
  const fresh = await withFreshLinks(
    job(),
    page({
      analysis: { audioSourceUrl: `${CDN}/a.m4a?sig=new` },
      candidates: [`${CDN}/1080.m4s?sig=new`],
      variants: [
        { height: 1080, url: `${CDN}/1080.m4s?sig=new` },
        { height: 720, url: `https://other.example/720.m4s?sig=new` },
      ],
    }),
  );
  assert.equal(fresh.url, `${CDN}/720.m4s?sig=old`);
  assert.equal(fresh.links.url, "https://other.example/720.m4s?sig=new");
  assert.equal(fresh.links.audioUrl, `${CDN}/a.m4a?sig=new`);
  assert.equal(fresh.type, "merge");
});

test("otherwise picks the same quality, or the page's only file", async () => {
  const candidates = [`${CDN}/x.mp4`];
  const variants = [
    { height: 1080, url: candidates[0] },
    { height: 720, url: `${CDN}/y.mp4` },
  ];
  const same = await withFreshLinks(job(), page({ candidates, variants }));
  assert.equal(same.links.url, `${CDN}/y.mp4`);
  assert.equal(same.type, "direct");
  const only = await withFreshLinks(job({ height: 0 }), page({ candidates }));
  assert.equal(only.links.url, candidates[0]);
});

test("never guesses between several files", async () => {
  const candidates = [`${CDN}/x.mp4`, `${CDN}/y.mp4`];
  assert.equal(await withFreshLinks(job(), page({ candidates })), null);
  const failed = async () => ({ ok: false });
  assert.equal(await withFreshLinks(job(), failed), null);
  assert.equal(await withFreshLinks(job({ pageUrl: "" }), failed), null);
});

test("leaves YouTube to yt-dlp, which always starts from the page", async () => {
  const youtube = job({ type: "youtube" });
  assert.equal(await withFreshLinks(youtube, assert.fail), youtube);
});

test("moves a queued yt-dlp Douyin download onto its page's file", async () => {
  const play =
    "https://aweme.snssdk.com/aweme/v1/play/?video_id=v1&ratio=1080p&line=0";
  const fresh = await withFreshLinks(
    job({
      pageUrl: "https://www.douyin.com/video/7723266789924293903",
      type: "douyin",
      url: "https://v3-web.douyinvod.com/old/video.mp4",
    }),
    page({ candidates: [play], provider: "douyin" }),
  );
  assert.equal(fresh.links.url, play);
  assert.equal(fresh.type, "direct");
});

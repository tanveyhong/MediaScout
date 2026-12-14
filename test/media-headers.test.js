"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { ffmpegInput, refererFor } = require("../src/media-headers");

test("sends the page Referer only where the media server needs it", () => {
  const page = "https://www.bilibili.com/video/BV17f2KBcEm7";
  assert.equal(refererFor(page), page);
  assert.equal(refererFor("https://archive.org/details/example"), "");
  assert.equal(
    refererFor("https://media.example.com/watch", true),
    "https://media.example.com/watch",
  );
  assert.equal(refererFor(""), "");
});

test("places request headers before the ffmpeg input they apply to", () => {
  const args = ffmpegInput(
    "https://cdn.example/a.m4s",
    "https://page.example/",
  );
  assert.equal(args[args.indexOf("-referer") + 1], "https://page.example/");
  assert.deepEqual(args.slice(-2), ["-i", "https://cdn.example/a.m4s"]);
  assert.deepEqual(ffmpegInput("file.mp4"), ["-i", "file.mp4"]);
});

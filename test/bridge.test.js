"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Pairing } = require("../src/bridge/pairing");
const { pickPlayable } = require("../src/bridge/probe");
const { subtitleToVtt } = require("../src/bridge/subtitles");

const EXTENSION = "chrome-extension://abcdefghijklmnop";
const withKey = (key) => ({ headers: { "x-media-scout-pairing": key } });

test("converts SRT and ASS subtitles to WebVTT", () => {
  assert.equal(
    subtitleToVtt("1\n00:00:01,500 --> 00:00:02,000\nHello\n"),
    "WEBVTT\n\n1\n00:00:01.500 --> 00:00:02.000\nHello\n",
  );
  const ass = [
    "[Script Info]",
    "[Events]",
    "Dialogue: 0,0:00:01.5,0:00:03.25,Default,,0,0,0,,{\\i1}Hi,\\Nthere",
  ].join("\n");
  assert.equal(
    subtitleToVtt(ass),
    "WEBVTT\n\n00:00:01.500 --> 00:00:03.250\nHi,\nthere\n",
  );
  assert.equal(subtitleToVtt("WEBVTT\n\nkept"), "WEBVTT\n\nkept");
});

test("picks H.264 with sound before other video, and skips pictures", () => {
  const probes = [
    { audioCodec: "", url: "cover", videoCodec: "mjpeg" },
    { audioCodec: "aac", url: "vp9", videoCodec: "vp9" },
    { audioCodec: "aac", url: "h264", videoCodec: "h264" },
    { audioCodec: "", empty: true, url: "nothing", videoCodec: "h264" },
  ];
  assert.equal(pickPlayable(probes).url, "h264");
  assert.equal(pickPlayable(probes.slice(0, 1)), null);
});

test("gives a silent video the sound of an audio-only link", () => {
  const picked = pickPlayable([
    { audioCodec: "", url: "video", videoCodec: "h264" },
    { audioCodec: "opus", url: "audio", videoCodec: "" },
  ]);
  assert.equal(picked.url, "video");
  assert.equal(picked.audioSourceUrl, "audio");
  assert.equal(picked.audioCodec, "opus");
});

test("falls back to the given link when nothing probes as video", () => {
  const fallback = { audioCodec: "", url: "hls", videoCodec: "" };
  assert.equal(pickPlayable([], fallback), fallback);
});

test("pairs the first extension when no code is set, and only that one", () => {
  const pairing = new Pairing();
  assert.equal(pairing.isPaired(), false);
  assert.equal(pairing.authorized(EXTENSION, withKey("")), true);
  assert.equal(pairing.isPaired(), true);
  assert.equal(
    pairing.authorized("chrome-extension://other", withKey("")),
    false,
  );
  assert.equal(pairing.authorized("https://example.com", withKey("")), false);
});

test("accepts a saved key without an Origin", () => {
  const pairing = new Pairing({ code: "123456", tokens: new Set(["key"]) });
  assert.equal(pairing.authorized("", withKey("key")), true);
  assert.equal(pairing.authorized("", withKey("nope")), false);
});

test("hands out a key once the user allows the request", async () => {
  let changed = 0;
  const pairing = new Pairing({
    approvePairing: async () => true,
    onTokensChanged: () => changed++,
  });
  const { id, number } = pairing.startRequest();
  assert.match(number, /^\d{2}$/);
  await new Promise(setImmediate);
  const answer = pairing.requestStatus(id);
  assert.equal(answer.status, "approved");
  assert.equal(pairing.tokens.has(answer.token), true);
  assert.equal(changed, 1);
  // Answered requests are forgotten.
  assert.equal(pairing.requestStatus(id), null);
});

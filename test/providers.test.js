"use strict";

// What each site adapter says when the site does not give what it needs.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { resolveBilibiliPage } = require("../src/providers/bilibili");
const { resolveDirectMedia } = require("../src/providers/direct-media");
const { resolveInternetArchive } = require("../src/providers/internet-archive");
const { resolveNnyyPage } = require("../src/providers/nnyy");
const { bundledExtensionVersion } = require("../src/versions");

const json = (body, status = 200) => ({
  json: async () => body,
  ok: status < 400,
  status,
});
const answers = (...responses) => {
  const requests = [];
  const fetchImpl = async (url) => {
    requests.push(url);
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  return { fetchImpl, requests };
};

const BILIBILI = "https://www.bilibili.com/video/BV1AM4y177fr";
const view = json({ code: 0, data: { cid: 7, pic: "", title: "Clip" } });

test("Bilibili: says why the video's details could not be read", async () => {
  const refused = await resolveBilibiliPage(
    BILIBILI,
    "BV1AM4y177fr",
    answers(json({}, 412)).fetchImpl,
  );
  assert.equal(refused.reason, "Bilibili metadata returned HTTP 412.");

  const hidden = await resolveBilibiliPage(
    BILIBILI,
    "BV1AM4y177fr",
    answers(json({ code: -404, data: null })).fetchImpl,
  );
  assert.equal(
    hidden.reason,
    "This Bilibili video is unavailable or not public.",
  );
});

test("Bilibili: says why there is no file to save", async () => {
  const refused = await resolveBilibiliPage(
    BILIBILI,
    "BV1AM4y177fr",
    answers(view, json({}, 500)).fetchImpl,
  );
  assert.equal(refused.reason, "Bilibili media returned HTTP 500.");

  const noMp4 = await resolveBilibiliPage(
    BILIBILI,
    "BV1AM4y177fr",
    answers(json({ code: 0, data: { cid: 7 } }), json({ code: 0, data: {} }))
      .fetchImpl,
  );
  assert.equal(noMp4.reason, "Bilibili did not expose a combined public MP4.");
});

test("Bilibili: offers each quality, the highest first", async () => {
  const { fetchImpl, requests } = answers(
    view,
    json({
      code: 0,
      data: {
        accept_description: ["高清 1080P", "清晰 480P"],
        accept_quality: [80, 32],
        durl: [{ size: "900", url: "https://cdn.example/1080.mp4" }],
        quality: 80,
      },
    }),
    json({
      code: 0,
      data: { durl: [{ size: "300", url: "https://cdn.example/480.mp4" }] },
    }),
  );
  const result = await resolveBilibiliPage(BILIBILI, "BV1AM4y177fr", fetchImpl);
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.variants.map(({ height, label, size }) => [height, label, size]),
    [
      [1080, "1080p", 900],
      [480, "480p", 300],
    ],
  );
  assert.deepEqual(result.candidates, ["https://cdn.example/1080.mp4"]);
  // The 480p link needed its own request.
  assert.match(requests[2], /qn=32/);
});

test("direct links: an error from the server is passed on", async () => {
  const result = await resolveDirectMedia(
    "https://media.example/gone.mp4",
    answers({ ok: false, status: 404 }).fetchImpl,
  );
  assert.equal(result.reason, "The direct media server returned HTTP 404.");
});

test("direct links: a server without HEAD still works by file type", async () => {
  const url = "https://media.example/clip%20one.mp4";
  const result = await resolveDirectMedia(
    url,
    answers(new Error("HEAD not allowed")).fetchImpl,
  );
  assert.equal(result.ok, true);
  assert.equal(result.title, "clip one");
  assert.equal(result.candidateSizes[url], 0);
});

test("direct links: a stream fragment is not a file", async () => {
  const result = await resolveDirectMedia(
    "https://media.example/segment-001.ts",
    answers({ headers: new Headers(), ok: true }).fetchImpl,
  );
  assert.equal(result.ok, false);
  assert.ok(result.reason);
});

test("Internet Archive: says why an item gave nothing", async () => {
  const missing = await resolveInternetArchive(
    "https://archive.org/details/x",
    "x",
    answers(json({}, 404)).fetchImpl,
  );
  assert.equal(missing.reason, "Internet Archive metadata returned HTTP 404.");

  const textOnly = await resolveInternetArchive(
    "https://archive.org/details/x",
    "x",
    answers(json({ files: [{ name: "notes.txt" }, {}, null] })).fetchImpl,
  );
  assert.equal(
    textOnly.reason,
    "This Internet Archive item exposes no complete supported media file.",
  );
});

test("Internet Archive: keeps at most 20 files, with safe links", async () => {
  const files = Array.from({ length: 25 }, (_, index) => ({
    name: `disc 1/part ${index}.mp4`,
    size: "10",
  }));
  const result = await resolveInternetArchive(
    "https://archive.org/details/big",
    "big",
    answers(json({ files })).fetchImpl,
  );
  assert.equal(result.candidates.length, 20);
  assert.equal(
    result.candidates[0],
    "https://archive.org/download/big/disc%201/part%200.mp4",
  );
  // Without a title, the item's name stands in.
  assert.equal(result.title, "big");
});

test("nnyy.in: says why a movie could not be read", async () => {
  const page = "https://nnyy.in/dianying/42.html";
  const cases = [
    [
      "https://nnyy.in/dianying/abc.html",
      [],
      "This nnyy.in movie URL is invalid.",
    ],
    [
      page,
      [new Error("offline")],
      "The nnyy.in media endpoint is unavailable.",
    ],
    [page, [json({}, 503)], "The nnyy.in media endpoint returned HTTP 503."],
    [
      page,
      [
        {
          json: async () => {
            throw new SyntaxError("Unexpected token <");
          },
          ok: true,
        },
      ],
      "The nnyy.in media endpoint returned invalid JSON.",
    ],
    [
      page,
      [json({ video_plays: [{ play_data: "https://cdn.example/a.mp4" }] })],
      "This nnyy.in movie exposes no supported HLS playlist.",
    ],
  ];
  for (const [url, responses, reason] of cases) {
    const result = await resolveNnyyPage(url, answers(...responses).fetchImpl);
    assert.deepEqual(result, { ok: false, reason }, url);
  }
});

test("reads the version of the extension in a folder", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ms-extension-"));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  assert.deepEqual(bundledExtensionVersion(directory), {
    available: false,
    version: "",
  });
  fs.writeFileSync(
    path.join(directory, "manifest.json"),
    JSON.stringify({ version: "1.4.2" }),
  );
  assert.deepEqual(bundledExtensionVersion(directory), {
    available: true,
    version: "1.4.2",
  });
});

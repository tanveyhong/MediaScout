"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const test = require("node:test");
const { createDownloader } = require("../src/downloader");

const YOUTUBE = {
  pageUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  title: "Clip",
  type: "youtube",
  url: "https://cdn.example/video",
};

function setup(t, { act, preferences = {} }) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "downloader-"));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  const calls = [];
  const events = [];
  const logged = [];
  const sources = [];
  const handles = new Map();
  const downloader = createDownloader({
    ffmpegPath: "ffmpeg",
    getDirectory: () => directory,
    getPreferences: () => preferences,
    handles,
    log: (_level, _event, details) => logged.push(details),
    mediaSource: async (urls) => {
      sources.push(...urls);
      return urls;
    },
    send: (channel, payload) => events.push([channel, payload]),
    spawnChild: (command, args) => {
      calls.push([path.basename(command), args]);
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      setImmediate(() => act(child, args));
      return child;
    },
  });
  return { calls, directory, downloader, events, handles, logged, sources };
}

const outputOf = (args) => args.find((arg) => /\.working\.\w+$/.test(arg));
const succeed = (child, args) => {
  fs.writeFileSync(outputOf(args), "media");
  child.emit("exit", 0);
};
const fail = (child, args) => {
  fs.writeFileSync(`${outputOf(args)}.part`, "half");
  child.stderr.write("ERROR: Not available");
  setImmediate(() => child.emit("exit", 1));
};

test("saves two downloads with the same title under different names", async (t) => {
  const { directory, downloader, handles } = setup(t, { act: succeed });
  await Promise.all([
    downloader.save(YOUTUBE),
    downloader.save({ ...YOUTUBE, url: "https://cdn.example/other" }),
  ]);
  assert.deepEqual(fs.readdirSync(directory).sort(), [
    "Clip (1).mp4",
    "Clip.mp4",
  ]);
  assert.equal(handles.size, 0);
});

test("leaves nothing behind when a download fails, and logs why", async (t) => {
  const { directory, downloader, logged } = setup(t, { act: fail });
  const result = await downloader.save(YOUTUBE);
  assert.equal(result.state, "interrupted");
  assert.equal(result.reason.code, "unknown");
  assert.match(logged[0].stderr, /Not available/);
  assert.deepEqual(fs.readdirSync(directory), []);
});

test("reports a stopped download as cancelled, not failed", async (t) => {
  const { downloader, logged } = setup(t, {
    act: (child, args) => {
      child.cancelled = true;
      fail(child, args);
    },
  });
  assert.equal((await downloader.save(YOUTUBE)).state, "cancelled");
  assert.deepEqual(logged, []);
});

test("applies audio-only to every kind of download", async (t) => {
  const { calls, downloader, sources } = setup(t, {
    act: fail,
    preferences: { audioOnly: true },
  });
  await downloader.save(YOUTUBE);
  for (const [, args] of calls.splice(0)) {
    assert.ok(args.includes("--extract-audio"));
    assert.match(outputOf(args), /\.mp3$/);
  }
  const url = "https://cdn.example/video.mp4";
  const audioUrl = "https://cdn.example/audio.m4a";
  await downloader.save({ audioUrl, pageUrl: "", type: "merge", url });
  await downloader.save({ pageUrl: "", type: "direct", url });
  await downloader.save({ pageUrl: "", type: "hls", url: `${url}.m3u8` });
  assert.deepEqual(sources, [audioUrl, url]);
  assert.equal(calls.length, 3);
  for (const [, args] of calls) {
    assert.ok(args.includes("libmp3lame"));
    assert.match(outputOf(args), /\.mp3$/);
  }
});

test("leaves plain files to the browser's own downloader", (t) => {
  const plain = { type: "direct", url: "https://cdn.example/song.mp3" };
  const { downloader } = setup(t, { preferences: { audioOnly: true } });
  assert.equal(downloader.save(plain), null);
  const video = { type: "direct", url: "https://cdn.example/video.mp4" };
  assert.equal(setup(t, {}).downloader.save(video), null);
});

test("reads from the fresh links, under the original URL", async (t) => {
  const { downloader, handles, sources } = setup(t, {
    act: (child, args) => {
      assert.deepEqual([...handles.keys()], ["https://cdn.example/old.mp4"]);
      succeed(child, args);
    },
    preferences: { audioOnly: true },
  });
  const links = { audioUrl: "", url: "https://cdn.example/new.mp4" };
  await downloader.save({
    links,
    type: "direct",
    url: "https://cdn.example/old.mp4",
  });
  assert.deepEqual(sources, [links.url]);
});

test("lets one download differ from the audio-only preference", (t) => {
  const { downloader } = setup(t, { preferences: { audioOnly: true } });
  const video = { type: "direct", url: "https://cdn.example/video.mp4" };
  assert.equal(downloader.save({ ...video, audioOnly: false }), null);
});

test("saves the video without subtitles when those fail", async (t) => {
  let attempts = 0;
  const { calls, downloader, events } = setup(t, {
    act: (child, args) => {
      attempts += 1;
      if (attempts > 1) return succeed(child, args);
      child.stderr.write("ERROR: Unable to download video subtitles for 'en'");
      return setImmediate(() => child.emit("exit", 1));
    },
  });
  const subtitle = { auto: true, code: "en-orig" };
  const result = await downloader.save({ ...YOUTUBE, height: 720, subtitle });
  assert.equal(result.state, "completed");
  const [[, first], [, second]] = calls;
  assert.ok(first.includes("--write-auto-subs") && first.includes("en-orig"));
  assert.ok(!second.includes("--embed-subs"));
  assert.match(first[first.indexOf("--format") + 1], /\[height=720\]/);
  assert.ok(events.some(([channel]) => channel === "app:notice"));
});

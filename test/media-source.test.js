"use strict";

const assert = require("node:assert/strict");
const { EventEmitter, once } = require("node:events");
const http = require("node:http");
const test = require("node:test");
const { startCaptureBridge } = require("../src/capture-bridge");
const { createMediaSource } = require("../src/media-source");

const URL_A = "https://cdn.example/a.mp4";

function setup({ listening = true, speedLimitKbps = 0 } = {}) {
  const bridge = new EventEmitter();
  const proxied = [];
  bridge.listening = listening;
  bridge.proxyMedia = (...args) => {
    proxied.push(args);
    return "local";
  };
  const state = { bridge };
  const mediaSource = createMediaSource({
    getBridge: () => state.bridge,
    getPreferences: () => ({ speedLimitKbps }),
  });
  return { mediaSource, proxied, state };
}

test("reads media directly unless the proxy is needed", async () => {
  const { mediaSource } = setup();
  assert.deepEqual(await mediaSource([URL_A]), [URL_A]);
  assert.deepEqual(await mediaSource([URL_A], "https://site.example/"), [
    URL_A,
  ]);
  const byBrowser = { byBrowser: true };
  assert.deepEqual(
    await mediaSource([URL_A], "https://site.example/", byBrowser),
    ["local"],
  );
  assert.deepEqual(
    await mediaSource([URL_A], "https://www.bilibili.com/video/BV1/"),
    ["local"],
  );
});

test("shares one speed limit between a download's streams", async () => {
  const { mediaSource, proxied } = setup({ speedLimitKbps: 100 });
  await mediaSource([URL_A, "https://cdn.example/b.m4a"]);
  assert.ok(proxied[0][3]);
  assert.equal(proxied[0][3], proxied[1][3]);
  assert.deepEqual(await mediaSource([URL_A], "", { limited: false }), [URL_A]);
});

test("does not wait forever for a bridge that cannot start", async () => {
  const { mediaSource, state } = setup({ listening: false, speedLimitKbps: 1 });
  const pending = mediaSource([URL_A]);
  const { bridge } = state;
  state.bridge = null;
  bridge.emit("error", new Error("Port in use"));
  assert.deepEqual(await pending, [URL_A]);
});

test("limits the speed of proxied media, also through a local link", async (t) => {
  const media = Buffer.alloc(300 * 1024, 7);
  const upstream = http.createServer((request, response) => {
    assert.equal(request.headers.referer, undefined);
    response.writeHead(200, { "content-length": media.length });
    response.end(media);
  });
  upstream.listen(0, "127.0.0.1");
  const bridge = startCaptureBridge(() => {}, 0);
  t.after(() => {
    upstream.close();
    bridge.shutdown();
  });
  await Promise.all([once(upstream, "listening"), once(bridge, "listening")]);
  const original = `http://127.0.0.1:${upstream.address().port}/a.mp4`;
  const mediaSource = createMediaSource({
    getBridge: () => bridge,
    getPreferences: () => ({ speedLimitKbps: 600 }),
  });
  const [limited] = await mediaSource([bridge.proxyMedia(original, "")]);
  const startedAt = Date.now();
  const body = Buffer.from(await (await fetch(limited)).arrayBuffer());
  const elapsed = Date.now() - startedAt;
  assert.deepEqual(body, media);
  assert.ok(elapsed >= 450 && elapsed < 2_000, `took ${elapsed} ms`);
});

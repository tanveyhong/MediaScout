"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { once } = require("node:events");
const { startCaptureBridge } = require("../src/capture-bridge");

test("rejects page resolution from ordinary web origins", async () => {
  const server = startCaptureBridge(() => {}, 0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://example.com",
      },
      body: JSON.stringify({ pageUrl: "https://instagram.com/reel/Test123/" }),
    });
    assert.equal(response.status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("removes the legacy response-capture endpoint", async () => {
  const server = startCaptureBridge(() => {}, 0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/capture`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "chrome-extension://abcdefghijklmnop",
      },
      body: JSON.stringify({ url: "https://media.example/file.mp4" }),
    });
    assert.equal(response.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("delivers queued browser commands only to extension origins", async () => {
  const server = startCaptureBridge(() => {}, 0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  server.enqueueCommand({
    type: "open-media",
    url: "https://media.example/file.mp4",
  });
  try {
    const response = await fetch(`http://127.0.0.1:${port}/commands`, {
      headers: { Origin: "chrome-extension://abcdefghijklmnop" },
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).commands.length, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("delivers a force-refresh command to the paired companion", async () => {
  const server = startCaptureBridge(() => {}, 0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  server.enqueueCommand({ type: "capture-active" });
  try {
    const response = await fetch(`http://127.0.0.1:${port}/commands`, {
      headers: { Origin: "chrome-extension://trustedcompanion" },
    });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).commands, [
      { type: "capture-active" },
    ]);
  } finally {
    server.shutdown();
  }
});

test("asks an older extension to reload once per version", async () => {
  let latest = "2.0.0";
  const server = startCaptureBridge(() => {}, 0, undefined, {
    extensionVersion: () => latest,
  });
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  const poll = async (version) => {
    const response = await fetch(`http://127.0.0.1:${port}/commands`, {
      headers: {
        Origin: "chrome-extension://trustedcompanion",
        "X-Media-Scout-Version": version,
      },
    });
    return (await response.json()).commands.map(({ type, version }) => ({
      type,
      version,
    }));
  };
  try {
    assert.deepEqual(await poll("1.9.0"), [
      { type: "reload", version: "2.0.0" },
    ]);
    assert.deepEqual(await poll("1.9.0"), []);
    assert.deepEqual(await poll("2.0.0"), []);
    latest = "2.1.0";
    assert.deepEqual(await poll("2.0.0"), [
      { type: "reload", version: "2.1.0" },
    ]);
  } finally {
    server.shutdown();
  }
});

test("pairs with one extension origin for the lifetime of the bridge", async () => {
  const server = startCaptureBridge(() => {}, 0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    const paired = await fetch(`http://127.0.0.1:${port}/commands`, {
      headers: { Origin: "chrome-extension://trustedcompanion" },
    });
    assert.equal(paired.status, 200);

    const other = await fetch(`http://127.0.0.1:${port}/commands`, {
      headers: { Origin: "chrome-extension://anotherextension" },
    });
    assert.equal(other.status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("requires the desktop pairing code when configured", async () => {
  const server = startCaptureBridge(
    () => {},
    0,
    () => ({}),
    { pairingCode: "123456" },
  );
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  const origin = "chrome-extension://trustedcompanion";
  try {
    const rejected = await fetch(`http://127.0.0.1:${port}/commands`, {
      headers: { Origin: origin },
    });
    assert.equal(rejected.status, 403);

    const paired = await fetch(`http://127.0.0.1:${port}/pair`, {
      method: "POST",
      headers: {
        Origin: origin,
        "X-Media-Scout-Pairing": "123456",
      },
    });
    assert.equal(paired.status, 200);

    const commands = await fetch(`http://127.0.0.1:${port}/commands`, {
      headers: { Origin: origin },
    });
    assert.equal(commands.status, 200);
  } finally {
    server.shutdown();
  }
});

test("reconnects a companion from its saved pairing code after restart", async () => {
  const server = startCaptureBridge(
    () => {},
    0,
    () => ({}),
    { pairingCode: "123456" },
  );
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    const status = await fetch(`http://127.0.0.1:${port}/status`, {
      headers: {
        Origin: "chrome-extension://trustedcompanion",
        "X-Media-Scout-Pairing": "123456",
      },
    });
    assert.equal(status.status, 200);
    assert.equal((await status.json()).paired, true);
  } finally {
    server.shutdown();
  }
});

test("rejects oversized capture payloads without resolving them", async () => {
  let captures = 0;
  const server = startCaptureBridge(() => {
    captures += 1;
  }, 0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "chrome-extension://trustedcompanion",
      },
      body: JSON.stringify({
        pageUrl: `https://example.com/${"x".repeat(1_100_000)}`,
      }),
    });
    assert.equal(response.status, 413);
    assert.equal(captures, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("shutdown destroys active bridge connections", async () => {
  const server = startCaptureBridge(() => {}, 0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  const socket = net.createConnection({ host: "127.0.0.1", port });
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });

  const closed = new Promise((resolve) => socket.once("close", resolve));
  server.shutdown();
  await closed;

  assert.equal(socket.destroyed, true);
  assert.equal(server.listening, false);
});

test("accepts the HLS request behind a FlixCloud blob player", async () => {
  const captures = [];
  const playlist = "https://media.example/episode/master.m3u8?token=test";
  const server = startCaptureBridge(
    (capture) => captures.push(capture),
    0,
    () => ({}),
    {
      probeMedia: async (url) => ({
        audioCodec: "",
        url,
        videoCodec: "",
      }),
      resolvePublicPage: async (pageUrl) => ({
        candidateTypes: {
          [playlist]: "application/vnd.apple.mpegurl",
        },
        candidates: [playlist],
        ok: true,
        pageUrl,
        title: "Episode 12",
      }),
    },
  );
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "chrome-extension://trustedcompanion",
      },
      body: JSON.stringify({
        mediaUrl: playlist,
        pageUrl: "https://reanime.to/watch/199221/12",
        title: "Episode 12",
      }),
    });
    assert.equal(response.status, 202);
    assert.equal(captures.length, 1);
    assert.equal(captures[0].url, playlist);
    assert.equal(captures[0].extension, ".m3u8");
    assert.equal(captures[0].mime, "application/vnd.apple.mpegurl");
    assert.equal(captures[0].pageHost, "reanime.to");
  } finally {
    server.shutdown();
  }
});

test("accepts captured Instagram CDN media", async () => {
  const captures = [];
  const mediaUrl =
    "https://vdownload-21.sb-cd.com/1/7/1762161-320p.mp4?secure=test";
  const server = startCaptureBridge(
    (capture) => captures.push(capture),
    0,
    () => ({}),
    {
      probeMedia: async (url) => ({
        audioCodec: "aac",
        url,
        videoCodec: "h264",
      }),
      resolvePublicPage: async () => ({ ok: false }),
    },
  );
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "chrome-extension://trustedcompanion",
      },
      body: JSON.stringify({
        mediaUrl,
        pageUrl: "https://www.instagram.com/reel/Test123/",
        mediaCandidates: [mediaUrl],
      }),
    });
    assert.equal(response.status, 202);
    const deliveredUrl = new URL(captures[0].url);
    assert.equal(deliveredUrl.hostname, "127.0.0.1");
    assert.match(deliveredUrl.pathname, /^\/media\/[a-f0-9-]+\/video\.mp4$/i);
    assert.equal(captures[0].extension, ".mp4");
  } finally {
    server.shutdown();
  }
});

test("reconnects from the saved code when Chrome omits the Origin header", async () => {
  const server = startCaptureBridge(
    () => {},
    0,
    () => ({}),
    { pairingCode: "123456" },
  );
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    const noCode = await fetch(`http://127.0.0.1:${port}/commands`);
    assert.equal(noCode.status, 403);
    const wrongCode = await fetch(`http://127.0.0.1:${port}/commands`, {
      headers: { "X-Media-Scout-Pairing": "654321" },
    });
    assert.equal(wrongCode.status, 403);
    assert.equal(server.isPaired(), false);

    const commands = await fetch(`http://127.0.0.1:${port}/commands`, {
      headers: { "X-Media-Scout-Pairing": "123456" },
    });
    assert.equal(commands.status, 200);
    assert.equal(server.isPaired(), true);

    const status = await fetch(`http://127.0.0.1:${port}/status`, {
      headers: { "X-Media-Scout-Pairing": "123456" },
    });
    assert.equal((await status.json()).paired, true);
  } finally {
    server.shutdown();
  }
});

test("rejects a web page preflight for the pairing header", async () => {
  const server = startCaptureBridge(
    () => {},
    0,
    () => ({}),
    { pairingCode: "123456" },
  );
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    const preflight = await fetch(`http://127.0.0.1:${port}/commands`, {
      method: "OPTIONS",
      headers: {
        "Access-Control-Request-Headers": "x-media-scout-pairing",
        "Access-Control-Request-Method": "GET",
        Origin: "https://attacker.example",
      },
    });
    assert.equal(preflight.status, 403);
  } finally {
    server.shutdown();
  }
});

async function withBridge(options, run) {
  const server = startCaptureBridge(() => {}, 0, undefined, options);
  await once(server, "listening");
  try {
    await run(`http://127.0.0.1:${server.address().port}`, server);
  } finally {
    server.shutdown();
  }
}

const EXTENSION = { Origin: "chrome-extension://abcdefgh" };

test("issues a key only after the user allows the extension", async () => {
  const tokens = new Set();
  let answer;
  const approvePairing = () => new Promise((resolve) => (answer = resolve));
  await withBridge(
    { approvePairing, pairingCode: "123456", tokens },
    async (base, server) => {
      const asked = await fetch(`${base}/pair-request`, {
        headers: EXTENSION,
        method: "POST",
      });
      const { number, requestId } = await asked.json();
      assert.match(number, /^\d{2}$/);
      const again = await fetch(`${base}/pair-request`, {
        headers: EXTENSION,
        method: "POST",
      });
      assert.equal(again.status, 429);
      const poll = () =>
        fetch(`${base}/pair-request/${requestId}`).then((r) => r.json());
      assert.equal((await poll()).status, "pending");
      assert.equal(server.isPaired(), false);
      answer(true);
      const { status, token } = await poll();
      assert.equal(status, "approved");
      assert.ok(tokens.has(token));
      const commands = await fetch(`${base}/commands`, {
        headers: { "X-Media-Scout-Pairing": token },
      });
      assert.equal(commands.status, 200);
      // The key is handed out once.
      assert.equal((await poll()).status, "expired");
      tokens.clear();
      const revoked = await fetch(`${base}/commands`, {
        headers: { "X-Media-Scout-Pairing": token },
      });
      assert.equal(revoked.status, 403);
    },
  );
});

test("refuses web pages and declined requests", async () => {
  const tokens = new Set();
  await withBridge(
    { approvePairing: async () => false, tokens },
    async (base) => {
      const web = await fetch(`${base}/pair-request`, {
        headers: { Origin: "https://example.com" },
        method: "POST",
      });
      assert.equal(web.status, 403);
      const asked = await fetch(`${base}/pair-request`, {
        headers: EXTENSION,
        method: "POST",
      });
      const { requestId } = await asked.json();
      const result = await fetch(`${base}/pair-request/${requestId}`);
      assert.equal((await result.json()).status, "denied");
      assert.equal(tokens.size, 0);
    },
  );
});

test("stops accepting the old code after repeated wrong guesses", async () => {
  await withBridge({ pairingCode: "123456" }, async (base) => {
    const status = (code) =>
      fetch(`${base}/status`, {
        headers: { "X-Media-Scout-Pairing": code },
      }).then((r) => r.json());
    for (let guess = 0; guess < 20; guess += 1) await status("000000");
    assert.equal((await status("123456")).paired, false);
  });
});

test("fetches Bilibili media in bounded ranges behind open-ended requests", async (t) => {
  const media = Buffer.alloc(9 * 1024 * 1024 + 123);
  for (let index = 0; index < media.length; index += 1) media[index] = index;
  const realFetch = globalThis.fetch;
  const ranges = [];
  t.mock.method(globalThis, "fetch", async (input, init) => {
    if (!String(input).startsWith("https://cdn.example/")) {
      return realFetch(input, init);
    }
    ranges.push(init.headers.Range);
    const match = /^bytes=(\d+)-(\d+)$/.exec(init.headers.Range || "");
    if (!match) return new Response("Forbidden", { status: 403 });
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), media.length - 1);
    return new Response(media.subarray(start, end + 1), {
      status: 206,
      headers: {
        "content-range": `bytes ${start}-${end}/${media.length}`,
        "content-type": "video/mp4",
      },
    });
  });
  const server = startCaptureBridge(() => {}, 0);
  t.after(() => server.shutdown());
  await once(server, "listening");
  const url = server.proxyMedia(
    "https://cdn.example/video.m4s",
    "https://www.bilibili.com/video/BV1GimUzfEyA/",
  );

  const whole = await realFetch(url);
  assert.equal(whole.status, 200);
  assert.deepEqual(Buffer.from(await whole.arrayBuffer()), media);

  const open = await realFetch(url, { headers: { Range: "bytes=1000-" } });
  assert.equal(open.status, 206);
  assert.equal(
    open.headers.get("content-range"),
    `bytes 1000-${media.length - 1}/${media.length}`,
  );
  assert.deepEqual(Buffer.from(await open.arrayBuffer()), media.subarray(1000));

  const bounded = await realFetch(url, { headers: { Range: "bytes=5-14" } });
  assert.equal(bounded.status, 206);
  assert.deepEqual(
    Buffer.from(await bounded.arrayBuffer()),
    media.subarray(5, 15),
  );

  assert.ok(ranges.length > 3);
  assert.ok(ranges.every((range) => /^bytes=\d+-\d+$/.test(range)));
});

test("tells which version of the extension is running", async (t) => {
  const bridge = startCaptureBridge(
    () => {},
    0,
    () => ({}),
    { tokens: new Set(["new-key", "old-key"]) },
  );
  t.after(() => bridge.shutdown());
  await once(bridge, "listening");
  const poll = (headers) =>
    fetch(`http://127.0.0.1:${bridge.address().port}/commands`, { headers });
  assert.deepEqual(bridge.extensionVersions(), []);
  await poll({
    "X-Media-Scout-Pairing": "wrong",
    "X-Media-Scout-Version": "9",
  });
  assert.deepEqual(bridge.extensionVersions(), []);
  await poll({
    "X-Media-Scout-Pairing": "new-key",
    "X-Media-Scout-Version": "0.7.12",
  });
  await poll({ "X-Media-Scout-Pairing": "old-key" });
  assert.deepEqual(bridge.extensionVersions(), ["0.7.12", ""]);
});

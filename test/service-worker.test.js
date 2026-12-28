"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "..", "browser-extension", "service-worker.js"),
  "utf8",
);

const ADDED = { body: { count: 1, ok: true }, ok: true, status: 202 };

function loadWorker(storage = {}, commands = [], resolved = ADDED) {
  const sent = [];
  const reloads = [];
  const badges = [];
  const event = { addListener() {} };
  const context = vm.createContext({
    chrome: {
      action: {
        setBadgeBackgroundColor: async () => {},
        setBadgeText: async (badge) => badges.push(badge),
        setTitle: async () => {},
      },
      alarms: { create() {}, onAlarm: event },
      commands: { onCommand: event },
      contextMenus: { onClicked: event },
      runtime: {
        getManifest: () => ({ version: "1.2.3" }),
        onInstalled: event,
        reload: () => reloads.push(true),
        onMessage: event,
      },
      storage: {
        local: {
          get: async () => storage,
          set: async (values) => Object.assign(storage, values),
        },
      },
      tabs: { onActivated: event, onUpdated: event },
      webRequest: { onBeforeRequest: event },
    },
    clearTimeout() {},
    fetch: async (url, options) => {
      if (url.endsWith("/resolve")) {
        sent.push(JSON.parse(options.body).pageUrl);
        return { json: async () => resolved.body, ...resolved };
      }
      return {
        json: async () => ({
          authorizedDomains: ["owner.example"],
          commands: url.endsWith("/commands") ? commands.splice(0) : [],
        }),
        ok: true,
      };
    },
    setTimeout() {},
    URL,
  });
  vm.runInContext(source, context);
  return {
    badges,
    poll: context.pollCommands,
    send: context.sendToApp,
    reloads,
    report: context.resolvePage,
    sent,
    storage,
  };
}

test("does not report ordinary pages", async () => {
  const { report, sent } = loadWorker();
  for (const url of [
    "https://bank.example/accounts",
    "https://www.youtube.com/",
    "https://www.instagram.com/someone/",
    "https://en.wikipedia.org/wiki/Cat",
    "https://notyoutube.com/watch?v=dQw4w9WgXcQ",
    "chrome://extensions",
  ]) {
    assert.equal(await report(url), false, url);
  }
  assert.deepEqual(sent, []);
});

test("reports pages the app can resolve on its own", async () => {
  const { report, sent } = loadWorker();
  const urls = [
    "https://www.youtube.com/watch?list=x&v=dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ",
    "https://www.instagram.com/reel/AbC_123/",
    "https://www.bilibili.com/video/BV1wKSwzDErt/",
    "https://www.douyin.com/video/7657927426404582641",
    "https://archive.org/details/ElephantsDream",
    "https://commons.wikimedia.org/wiki/File:Sample.webm",
  ];
  for (const url of urls) assert.equal(await report(url), true, url);
  assert.deepEqual(sent, urls);
});

test("reports any page with media, or that the user asked for", async () => {
  const { report, sent } = loadWorker();
  await report("https://site.example/a", {
    mediaUrl: "https://site.example/clip.mp4",
  });
  await report("https://site.example/b", { requested: true });
  assert.deepEqual(sent, ["https://site.example/a", "https://site.example/b"]);
});

test("reports the domains the user authorized in the app", async () => {
  const { report, sent, storage } = loadWorker();
  await new Promise(setImmediate);
  assert.deepEqual([...storage.authorizedDomains], ["owner.example"]);
  await report("https://media.owner.example/watch/1");
  await report("https://notowner.example/watch/1");
  assert.deepEqual(sent, ["https://media.owner.example/watch/1"]);
});

test("reloads once for each newer version the app comes with", async () => {
  const commands = [];
  const { poll, reloads, storage } = loadWorker({}, commands);
  // The worker polls once when it starts.
  await new Promise((resolve) => setImmediate(resolve));
  commands.push({ type: "reload", version: "1.3.0" });
  await poll();
  assert.equal(reloads.length, 1);
  assert.equal(storage.reloadedFor, "1.3.0");
  // Still old after the reload: the files it runs from are old too.
  commands.push({ type: "reload", version: "1.3.0" });
  await poll();
  assert.equal(reloads.length, 1);
});

test("sends nothing on its own when automatic sending is off", async () => {
  const page = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const { report, send, sent } = loadWorker({ autoSend: false });
  assert.equal(await report(page), false);
  assert.equal(
    await report(page, { mediaUrl: "https://cdn.example/a.mp4" }),
    false,
  );
  assert.deepEqual(sent, []);
  assert.equal((await send(page, { requested: true })).ok, true);
  assert.deepEqual(sent, [page]);
});

test("sends a page again when asked, but a playing video only once", async () => {
  const page = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const { report, send, sent } = loadWorker();
  assert.equal(await report(page), true);
  assert.equal(await report(page), false);
  assert.deepEqual(
    { ...(await send(page, { requested: true })) },
    {
      count: 1,
      ok: true,
    },
  );
  assert.equal(sent.length, 2);
});

test("says why the app could not use a page, and marks its tab", async () => {
  const { badges, send } = loadWorker({}, [], {
    body: { ok: false, reason: "This post is private." },
    ok: false,
    status: 422,
  });
  const result = await send("https://www.instagram.com/p/abc/", {
    requested: true,
    tabId: 7,
  });
  assert.deepEqual(
    { ...result },
    { message: "This post is private.", ok: false },
  );
  assert.deepEqual({ ...badges.at(-1) }, { tabId: 7, text: "!" });
});

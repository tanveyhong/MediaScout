"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { supportedLinksIn, watchClipboard } = require("../src/clipboard-links");

test("finds the supported links in a share message", () => {
  const message =
    "5.12 复制打开抖音，看看【某人的作品】 https://v.douyin.com/grEoNNgRiBU/ " +
    "https://example.com/page https://www.youtube.com/watch?v=dQw4w9WgXcQ " +
    "https://v.douyin.com/grEoNNgRiBU/";
  assert.deepEqual(supportedLinksIn(message), [
    "https://v.douyin.com/grEoNNgRiBU/",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  ]);
  assert.deepEqual(supportedLinksIn("no links here"), []);
});

test("takes links of the user's own sites too", () => {
  const link = "https://media.owner.example/watch/1";
  assert.deepEqual(supportedLinksIn(link), []);
  assert.deepEqual(supportedLinksIn(link, "owner.example"), [link]);
});

test("offers each new copy once, and only while watching", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let copied = "";
  let watching = false;
  const offered = [];
  const stop = watchClipboard({
    authorizedDomains: () => "",
    clipboard: { readText: () => copied },
    intervalMs: 100,
    isWatching: () => watching,
    offer: (urls) => offered.push(urls),
  });
  copied = "https://youtu.be/dQw4w9WgXcQ";
  t.mock.timers.tick(100);
  assert.deepEqual(offered, []);
  watching = true;
  t.mock.timers.tick(100);
  t.mock.timers.tick(100);
  assert.deepEqual(offered, [["https://youtu.be/dQw4w9WgXcQ"]]);
  copied = "plain words";
  t.mock.timers.tick(100);
  assert.equal(offered.length, 1);
  stop();
  copied = "https://youtu.be/aaaaaaaaaaa";
  t.mock.timers.tick(100);
  assert.equal(offered.length, 1);
});

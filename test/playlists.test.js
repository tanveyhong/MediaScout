"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { mapLimit } = require("../src/concurrency");
const { listPlaylist, normalizePlaylistUrl } = require("../src/playlists");

test("recognizes playlists and channels, but not single videos", () => {
  const root = "https://www.youtube.com";
  for (const [url, expected] of [
    ["youtube.com/playlist?list=PL_a-1&si=x", `${root}/playlist?list=PL_a-1`],
    ["https://m.youtube.com/@name", `${root}/@name/videos`],
    [`${root}/@name/featured`, `${root}/@name/videos`],
    [`${root}/channel/UC123/shorts`, `${root}/channel/UC123/shorts`],
    [`${root}/watch?v=dQw4w9WgXcQ&list=PL1`, ""],
    [`${root}/feed/subscriptions`, ""],
    ["https://example.com/playlist?list=PL1", ""],
    ["not a link", ""],
  ]) {
    assert.equal(normalizePlaylistUrl(url), expected, url);
  }
});

test("lists what can be saved", async () => {
  const id = (index) => String(index).padStart(11, "a");
  const entries = [
    { duration: 61, id: id(1), title: "First" },
    { id: id(2), title: "[Private video]" },
    { id: id(3), live_status: "is_upcoming", title: "Soon" },
    { id: "UC-not-a-video", title: "Channel" },
  ];
  const { playlist } = await listPlaylist("x", async () => ({
    entries,
    title: "Mine",
  }));
  assert.deepEqual(playlist, {
    entries: [
      {
        duration: 61,
        title: "First",
        url: `https://www.youtube.com/watch?v=${id(1)}`,
      },
    ],
    title: "Mine",
    truncated: false,
  });
  const long = await listPlaylist("x", async (_url, { playlistEnd }) => ({
    entries: Array.from({ length: playlistEnd }, (_, index) => ({
      id: id(index),
    })),
  }));
  assert.equal(long.playlist.entries.length, 300);
  assert.equal(long.playlist.truncated, true);
});

test("explains a playlist that cannot be opened", async () => {
  const empty = await listPlaylist("x", async () => ({ entries: [] }));
  assert.equal(empty.ok, false);
  const failed = await listPlaylist("x", async () => {
    throw new Error("The playlist does not exist.");
  });
  assert.match(failed.reason, /isn't available/);
});

test("runs a few at a time and keeps the order", async () => {
  let running = 0;
  let most = 0;
  const results = await mapLimit([5, 1, 4, 2, 3], 2, async (value) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setTimeout(resolve, value * 3));
    running -= 1;
    return value * 10;
  });
  assert.deepEqual(results, [50, 10, 40, 20, 30]);
  assert.equal(most, 2);
});

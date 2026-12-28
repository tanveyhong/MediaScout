"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createDownloadFinisher } = require("../src/download-history");

function setup(t, preferences = { nativeNotifications: true }) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ms-history-"));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  const history = [];
  const sent = [];
  const notices = [];
  const completedPaths = new Set();
  const finish = createDownloadFinisher({
    appData: () => ({
      addHistory: (entry) => history.push(entry),
      hasFingerprint: () => false,
      log() {},
    }),
    completedPaths,
    notify: (notice) => notices.push(notice),
    preferences: () => preferences,
    send: (channel, payload) => sent.push([channel, payload]),
  });
  return { completedPaths, directory, finish, history, notices, sent };
}

test("records a saved file with its size", (t) => {
  const { completedPaths, directory, finish, history, notices, sent } =
    setup(t);
  const file = path.join(directory, "clip.mp4");
  fs.writeFileSync(file, "media");
  finish(
    { title: "Clip", url: "https://cdn.example/clip.mp4" },
    { filename: "clip.mp4", outputPath: file, state: "completed" },
  );
  assert.equal(history[0].size, 5);
  assert.equal(history[0].path, file);
  assert.equal(history[0].request, undefined);
  assert.ok(completedPaths.has(path.resolve(file)));
  assert.deepEqual(sent.at(-1), [
    "download:finished",
    {
      filename: "clip.mp4",
      path: file,
      reason: "",
      state: "completed",
      url: "https://cdn.example/clip.mp4",
    },
  ]);
  assert.equal(notices[0].title, "Download complete");
});

test("keeps what a failed download needs to be tried again", (t) => {
  const { finish, history, notices } = setup(t);
  const descriptor = { title: "Clip", url: "https://cdn.example/clip.mp4" };
  finish(descriptor, {
    reason: { code: "expired", message: "The link expired." },
    state: "interrupted",
  });
  assert.deepEqual(history[0].request, descriptor);
  assert.equal(history[0].reason, "The link expired.");
  assert.equal(notices[0].body, "Clip: The link expired.");
});

test("stays quiet for cancelled downloads, and when asked to", (t) => {
  const quiet = setup(t, { nativeNotifications: false });
  quiet.finish({ url: "https://cdn.example/a.mp4" }, { state: "interrupted" });
  const cancelled = setup(t);
  cancelled.finish(
    { url: "https://cdn.example/b.mp4" },
    { state: "cancelled" },
  );
  assert.equal(quiet.notices.length + cancelled.notices.length, 0);
  assert.equal(cancelled.history[0].state, "cancelled");
});

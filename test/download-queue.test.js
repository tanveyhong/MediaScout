"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { DownloadQueue } = require("../src/download-queue");

const settle = () => new Promise(setImmediate);
const item = (name) => ({ title: name, url: `https://cdn.example/${name}` });

function setup(t, options = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "queue-"));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  const statePath = path.join(directory, "queue.json");
  const running = new Map();
  const events = [];
  const queue = new DownloadQueue({
    concurrency: () => 1,
    isHeld: () => false,
    onError: () => {},
    run: ({ title }) =>
      new Promise((resolve, reject) => running.set(title, { reject, resolve })),
    send: (channel, payload) => events.push([channel, payload]),
    statePath,
    ...options,
  });
  const saved = () =>
    JSON.parse(fs.readFileSync(statePath, "utf8")).map(({ title }) => title);
  return { events, queue, running, saved, statePath };
}

test("runs downloads in order, and carries on after one fails", async (t) => {
  const { events, queue, running, saved } = setup(t);
  queue.enqueue(item("a"));
  queue.enqueue(item("b"));
  await settle();
  assert.deepEqual([...running.keys()], ["a"]);
  assert.deepEqual(saved(), ["a", "b"]);
  running.get("a").reject(new Error("Broken"));
  await settle();
  assert.deepEqual([...running.keys()], ["a", "b"]);
  assert.deepEqual(saved(), ["b"]);
  const finished = events.filter(([name]) => name === "download:finished");
  assert.equal(finished[0][1].state, "interrupted");
});

test("joins a second request for the same URL", async (t) => {
  const { queue } = setup(t);
  const first = queue.enqueue(item("a"));
  const waiting = queue.enqueue(item("b"));
  assert.equal(queue.enqueue(item("a")).jobId, first.jobId);
  assert.equal(queue.enqueue(item("b")).jobId, waiting.jobId);
  const { active, queued } = queue.list();
  assert.deepEqual([active.length, queued.length], [1, 1]);
});

test("reorders and cancels downloads that are waiting", (t) => {
  const { queue, saved } = setup(t);
  for (const name of ["a", "b", "c"]) queue.enqueue(item(name));
  const { queued } = queue.list();
  assert.equal(queue.move(queued[1].id, "up"), true);
  assert.equal(queue.move(queued[1].id, "up"), false);
  assert.equal(queue.move(queued[1].id, "sideways"), false);
  assert.equal(queue.move(queued[1].id, 5), false);
  assert.deepEqual(saved(), ["a", "c", "b"]);
  assert.equal(queue.cancelWaiting(item("c").url), true);
  assert.equal(queue.cancelWaiting(item("a").url), false);
  assert.deepEqual(saved(), ["a", "b"]);
});

test("moves a waiting download to the top or to a place in line", (t) => {
  const { queue, saved } = setup(t);
  for (const name of ["a", "b", "c", "d"]) queue.enqueue(item(name));
  const id = (name) =>
    queue.list().queued.find((job) => job.url === item(name).url).id;
  assert.equal(queue.move(id("d"), "top"), true);
  assert.deepEqual(saved(), ["a", "d", "b", "c"]);
  assert.equal(queue.move(id("d"), "top"), false);
  assert.equal(queue.move(id("d"), 2), true);
  assert.deepEqual(saved(), ["a", "b", "c", "d"]);
});

test("keeps unfinished downloads when closed, and restores them", async (t) => {
  const { queue, running, saved, statePath } = setup(t);
  queue.enqueue(item("a"));
  queue.enqueue(item("b"));
  await settle();
  queue.close();
  running.get("a").resolve();
  await settle();
  assert.deepEqual([...running.keys()], ["a"]);
  assert.deepEqual(saved(), ["a", "b"]);

  const next = setup(t, { isHeld: () => true, statePath });
  next.queue.restore();
  assert.deepEqual(saved(), ["a", "b"]);
});

test("says which downloads may have expired links", async (t) => {
  const seen = [];
  const { queue, statePath } = setup(t, {
    concurrency: () => 9,
    run: async ({ title }, { stale }) => seen.push([title, stale]),
  });
  fs.writeFileSync(statePath, JSON.stringify([item("restored")]));
  queue.restore();
  queue.enqueue(item("new"));
  queue.enqueue(item("retried"), { stale: true });
  await settle();
  assert.deepEqual(seen, [
    ["restored", true],
    ["new", false],
    ["retried", true],
  ]);
});

test("queues a playlist, skipping what is already queued", (t) => {
  const { events, queue, saved } = setup(t);
  queue.enqueue(item("a"));
  assert.equal(queue.enqueueAll([item("a"), item("b"), item("c")]), 2);
  assert.deepEqual(saved(), ["a", "b", "c"]);
  queue.cancelAllWaiting();
  assert.deepEqual(saved(), ["a"]);
  const cancelled = events.filter(([, { state }]) => state === "cancelled");
  assert.equal(cancelled.length, 2);
});

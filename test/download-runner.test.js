"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createDownloadRunner } = require("../src/download-runner");

const JOB = { url: "https://cdn.example/a.mp4" };
const FRESH = { ...JOB, links: { url: "https://cdn.example/b.mp4" } };
const EXPIRED = { reason: { code: "expired" }, state: "interrupted" };
const DONE = { state: "completed" };

function setup({ closing = false, refresh = async () => FRESH, results }) {
  const attempts = [];
  const finished = [];
  const handles = new Map();
  const run = createDownloadRunner({
    attempt: async (descriptor) => {
      attempts.push(descriptor);
      const result = results.shift();
      if (result instanceof Error) throw result;
      return result;
    },
    handles,
    isClosing: () => closing,
    onFinished: (descriptor, result) => finished.push([descriptor, result]),
    refresh: (descriptor) => refresh(descriptor, handles),
    send() {},
  });
  return { attempts, finished, handles, run };
}

test("gets a new link when the old one has expired", async () => {
  const { attempts, finished, handles, run } = setup({
    results: [EXPIRED, DONE],
  });
  await run(JOB);
  assert.deepEqual(attempts, [JOB, FRESH]);
  assert.deepEqual(finished, [[JOB, DONE]]);
  assert.equal(handles.size, 0);
});

test("gets a new link first for a download from last time", async () => {
  const { attempts, finished, run } = setup({ results: [EXPIRED] });
  await run(JOB, { stale: true });
  assert.deepEqual(attempts, [FRESH]);
  assert.deepEqual(finished, [[JOB, EXPIRED]]);
});

test("tries the old link when there is no new one", async () => {
  const refresh = async () => {
    throw new Error("Offline");
  };
  const { attempts, finished, run } = setup({ refresh, results: [DONE] });
  await run(JOB, { stale: true });
  assert.deepEqual(attempts, [JOB]);
  assert.equal(finished[0][1], DONE);
});

test("does not start again for other failures, or while closing", async () => {
  const other = { reason: { code: "disk-full" }, state: "interrupted" };
  const first = setup({ results: [other] });
  await first.run(JOB);
  const second = setup({ closing: true, results: [EXPIRED] });
  await second.run(JOB);
  assert.equal(first.attempts.length + second.attempts.length, 2);
});

test("can be cancelled while it gets a new link", async () => {
  const { attempts, finished, run } = setup({
    refresh: async ({ url }, handles) => {
      handles.get(url).cancel();
      return FRESH;
    },
    results: [EXPIRED],
  });
  await run(JOB);
  assert.equal(attempts.length, 1);
  assert.equal(finished[0][1].state, "cancelled");
});

test("explains a download that could not start", async () => {
  const { finished, run } = setup({ results: [new Error("ENOENT: D:\\x")] });
  await run(JOB);
  assert.equal(finished[0][1].reason.code, "folder");
});

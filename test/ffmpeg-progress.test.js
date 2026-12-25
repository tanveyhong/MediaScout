"use strict";

const assert = require("node:assert/strict");
const { PassThrough } = require("node:stream");
const test = require("node:test");
const { watchFfmpegProgress } = require("../src/ffmpeg-progress");

function fakeChild() {
  return { stderr: new PassThrough(), stdout: new PassThrough() };
}

test("reports percent, speed and ETA, even when lines arrive in pieces", async () => {
  const child = fakeChild();
  const updates = [];
  watchFfmpegProgress(child, (update) => updates.push(update));
  child.stderr.write("  Duration: 00:01:4");
  child.stderr.write("0.00, start: 0.000000\n  Duration: 00:01:39.50, start\n");
  await new Promise(setImmediate);
  child.stdout.write("out_time_ms=250");
  child.stdout.write("00000\r\nspeed=5.0x\r\nprogress=conti");
  child.stdout.write("nue\r\n");
  await new Promise(setImmediate);
  assert.deepEqual(updates, [{ eta: "0:15", percent: 25, speed: "5.0x" }]);
});

test("copes with values ffmpeg does not know yet", async () => {
  const child = fakeChild();
  const updates = [];
  watchFfmpegProgress(child, (update) => updates.push(update));
  child.stderr.write("  Duration: 00:01:40.00, start: 0.000000\n");
  await new Promise(setImmediate);
  child.stdout.write("out_time_ms=N/A\nspeed=N/A\nprogress=continue\n");
  child.stdout.write("out_time_ms=100000000\nspeed=9x\nprogress=end\n");
  await new Promise(setImmediate);
  assert.deepEqual(updates, [{ eta: "", percent: 0, speed: "" }]);
});

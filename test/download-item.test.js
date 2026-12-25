"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { BatteryPause, resumeWhenInterrupted } = require("../src/download-item");

class FakeItem extends EventEmitter {
  constructor() {
    super();
    this.bytes = 0;
    this.paused = false;
    this.resumable = true;
    this.resumed = 0;
  }
  canResume() {
    return this.resumable;
  }
  cancel() {
    this.emit("done", {}, "cancelled");
  }
  getReceivedBytes() {
    return this.bytes;
  }
  isPaused() {
    return this.paused;
  }
  pause() {
    this.paused = true;
  }
  resume() {
    this.paused = false;
    this.resumed += 1;
  }
  update(state) {
    this.emit("updated", {}, state);
  }
}

function watch(item, delays) {
  const states = [];
  const reportedState = resumeWhenInterrupted(item, delays);
  item.once("done", (_event, state) => states.push(reportedState(state)));
  return states;
}

test("resumes a dropped download, then reports it failed", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const item = new FakeItem();
  const states = watch(item, [10, 20]);
  item.update("interrupted");
  item.update("interrupted");
  t.mock.timers.tick(10);
  assert.equal(item.resumed, 1);
  item.update("interrupted");
  t.mock.timers.tick(20);
  assert.equal(item.resumed, 2);
  assert.deepEqual(states, []);
  item.update("interrupted");
  assert.deepEqual(states, ["interrupted"]);
});

test("starts counting again once a resumed download makes progress", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const item = new FakeItem();
  const states = watch(item, [10]);
  for (let drop = 1; drop <= 4; drop += 1) {
    item.update("interrupted");
    t.mock.timers.tick(10);
    item.bytes = drop * 100;
    item.update("progressing");
  }
  assert.equal(item.resumed, 4);
  assert.deepEqual(states, []);
});

test("keeps a user's cancel as cancelled and stops retrying", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const item = new FakeItem();
  const states = watch(item, [10]);
  item.update("interrupted");
  item.cancel();
  t.mock.timers.tick(10);
  assert.equal(item.resumed, 0);
  assert.deepEqual(states, ["cancelled"]);
});

test("does not resume a download that is paused", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const item = new FakeItem();
  watch(item, [10]);
  item.pause();
  item.update("interrupted");
  t.mock.timers.tick(10);
  assert.equal(item.resumed, 0);
  assert.equal(item.paused, true);
});

test("resumes only the downloads that the battery paused", () => {
  const battery = new BatteryPause();
  const running = new FakeItem();
  const pausedByUser = new FakeItem();
  const takenOver = new FakeItem();
  const process = { kill() {} };
  pausedByUser.pause();
  const handles = [running, pausedByUser, takenOver, process];
  battery.pause(handles);
  assert.deepEqual(
    [running.paused, pausedByUser.paused, takenOver.paused],
    [true, true, true],
  );
  battery.forget(takenOver);
  battery.resume(handles);
  assert.deepEqual(
    [running.paused, pausedByUser.paused, takenOver.paused],
    [false, true, true],
  );
});

"use strict";

const RETRY_DELAYS_MS = Object.freeze([1_000, 3_000, 8_000]);

// Chromium leaves a download that lost its connection "interrupted" for the app
// to resume, and never reports it as done. Resumes it a few times, then cancels
// it so that it does finish. The returned function gives the state to report.
function resumeWhenInterrupted(item, delays = RETRY_DELAYS_MS) {
  let attempt = 0;
  let furthestByte = 0;
  let gaveUp = false;
  let timer = null;
  item.on("updated", (_event, state) => {
    if (state !== "interrupted") {
      if (item.getReceivedBytes() > furthestByte) {
        furthestByte = item.getReceivedBytes();
        attempt = 0;
      }
      return;
    }
    if (timer) return;
    if (attempt >= delays.length || !item.canResume()) {
      gaveUp = true;
      item.cancel();
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      // A paused download stays paused; resuming it reconnects.
      if (!item.isPaused()) item.resume();
    }, delays[attempt]);
    attempt += 1;
  });
  item.once("done", () => clearTimeout(timer));
  return (state) => (gaveUp && state === "cancelled" ? "interrupted" : state);
}

// Remembers which downloads it paused, so that ones the user paused stay paused.
class BatteryPause {
  constructor() {
    this.paused = new WeakSet();
  }

  pause(handles) {
    for (const handle of handles) {
      if (typeof handle.pause !== "function" || handle.isPaused()) continue;
      handle.pause();
      this.paused.add(handle);
    }
  }

  resume(handles) {
    for (const handle of handles) {
      if (this.paused.delete(handle) && handle.isPaused()) handle.resume();
    }
  }

  // The user took over this download's pause state.
  forget(handle) {
    this.paused.delete(handle);
  }
}

module.exports = { BatteryPause, resumeWhenInterrupted };

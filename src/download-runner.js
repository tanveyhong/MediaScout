"use strict";

const { failureReason } = require("./failure-reason");

const CANCELLED = Object.freeze({ state: "cancelled" });

// Takes a queued download from start to finish. When its link has expired, or
// is old enough that it probably has, it gets a new one from the page first.
function createDownloadRunner({
  attempt,
  handles,
  isClosing,
  onFinished,
  refresh,
  send,
}) {
  async function tryOnce(descriptor) {
    try {
      return await attempt(descriptor);
    } catch (error) {
      return { reason: failureReason(error.message), state: "interrupted" };
    }
  }

  return async function run(descriptor, { stale = false } = {}) {
    const { url } = descriptor;
    // Lets Cancel work while there is no process or transfer to stop.
    let cancelled = false;
    const waiting = {
      cancel() {
        cancelled = true;
      },
    };
    const getFreshLinks = async () => {
      handles.set(url, waiting);
      send("download:progress", {
        percent: 0,
        phase: "Getting a fresh link…",
        state: "progressing",
        url,
      });
      try {
        return await refresh(descriptor);
      } catch {
        return null;
      } finally {
        handles.delete(url);
      }
    };

    let fresh = stale ? await getFreshLinks() : null;
    let result = cancelled ? CANCELLED : await tryOnce(fresh || descriptor);
    if (result.reason?.code === "expired" && !fresh && !isClosing()) {
      fresh = await getFreshLinks();
      if (cancelled) result = CANCELLED;
      else if (fresh) result = await tryOnce(fresh);
    }
    onFinished(descriptor, result);
  };
}

module.exports = { createDownloadRunner };

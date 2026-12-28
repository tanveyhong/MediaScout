"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { parseHttpUrl } = require("./policy");

// Media links can expire within hours, so a job that waited this long, or since
// the app last ran, needs new ones.
const STALE_AFTER_MS = 30 * 60 * 1000;

const publicJob = (state) => (job) => ({
  id: job.id,
  queuedAt: job.queuedAt,
  state,
  title: job.descriptor.title || "",
  url: job.descriptor.url,
});

// Runs downloads a few at a time and saves the unfinished ones, so that they
// start again with the app. A descriptor holds what is needed to do that.
class DownloadQueue {
  constructor({ concurrency, isHeld, onError, run, send, statePath }) {
    Object.assign(this, { concurrency, isHeld, onError, run, send, statePath });
    this.active = new Map();
    this.waiting = [];
    this.closed = false;
  }

  get activeCount() {
    return this.active.size;
  }

  enqueue(descriptor, options) {
    const { existing, job } = this.add(descriptor, options);
    if (existing) {
      this.send("app:notice", {
        message: "This file is already being downloaded.",
      });
    } else {
      this.save();
      this.pump();
    }
    return { jobId: job.id, ok: true, queued: true };
  }

  // Returns how many were not in the queue yet.
  enqueueAll(descriptors, options) {
    const added = descriptors.filter(
      (descriptor) => !this.add(descriptor, options).existing,
    );
    this.save();
    this.pump();
    return added.length;
  }

  add(descriptor, { stale = false } = {}) {
    const { url } = descriptor;
    // Downloads are tracked by URL, so a second one would orphan the first.
    const isSameUrl = (job) => job.descriptor.url === url;
    const waitingIndex = this.waiting.findIndex(isSameUrl);
    const existing =
      this.waiting[waitingIndex] || [...this.active.values()].find(isSameUrl);
    if (existing) {
      if (waitingIndex >= 0) this.announce(existing, waitingIndex + 1);
      return { existing: true, job: existing };
    }
    const job = {
      descriptor,
      id: crypto.randomUUID(),
      queuedAt: new Date().toISOString(),
      stale,
    };
    this.waiting.push(job);
    this.announce(job, this.waiting.length);
    return { existing: false, job };
  }

  announce(job, position) {
    this.send("download:queued", {
      id: job.id,
      position,
      url: job.descriptor.url,
    });
  }

  pump() {
    if (this.closed || this.isHeld()) return;
    while (this.active.size < this.concurrency() && this.waiting.length) {
      const job = this.waiting.shift();
      this.active.set(job.id, job);
      this.save();
      this.runJob(job);
    }
  }

  async runJob(job) {
    try {
      // Saved downloads are queued before the rest of the app has started.
      await null;
      const waitedMs = Date.now() - Date.parse(job.queuedAt);
      await this.run(job.descriptor, {
        stale: job.stale || waitedMs > STALE_AFTER_MS,
      });
    } catch (error) {
      this.onError(error);
      this.send("download:finished", {
        filename: "",
        path: "",
        reason: "The download could not be started.",
        state: "interrupted",
        url: job.descriptor.url,
      });
    }
    this.active.delete(job.id);
    this.send("download:queue-changed", {});
    this.save();
    this.pump();
  }

  cancelWaiting(url) {
    const index = this.waiting.findIndex((job) => job.descriptor.url === url);
    if (index < 0) return false;
    this.drop(this.waiting.splice(index, 1));
    return true;
  }

  cancelAllWaiting() {
    this.drop(this.waiting.splice(0));
  }

  drop(jobs) {
    this.save();
    for (const { descriptor } of jobs) {
      this.send("download:finished", {
        filename: "",
        path: "",
        state: "cancelled",
        url: descriptor.url,
      });
    }
  }

  // Moves a waiting download "up", "down", to the "top", or to a place in line.
  move(id, where) {
    const index = this.waiting.findIndex((job) => job.id === id);
    const target =
      { down: index + 1, top: 0, up: index - 1 }[where] ??
      (Number.isInteger(where) ? where : -1);
    if (index < 0 || target === index || !this.waiting[target]) return false;
    const [job] = this.waiting.splice(index, 1);
    this.waiting.splice(target, 0, job);
    this.save();
    return true;
  }

  list() {
    return {
      active: [...this.active.values()].map(publicJob("active")),
      queued: this.waiting.map(publicJob("queued")),
    };
  }

  // Stops starting downloads, and keeps the unfinished ones for next time.
  close() {
    if (this.closed) return;
    this.save();
    this.closed = true;
  }

  save() {
    if (this.closed) return;
    const descriptors = [...this.active.values(), ...this.waiting].map(
      (job) => job.descriptor,
    );
    fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
    fs.writeFileSync(this.statePath, JSON.stringify(descriptors, null, 2));
  }

  restore() {
    let descriptors = [];
    try {
      descriptors = JSON.parse(fs.readFileSync(this.statePath, "utf8"));
    } catch {
      // No saved queue.
    }
    fs.rmSync(this.statePath, { force: true });
    if (!Array.isArray(descriptors)) return;
    this.enqueueAll(
      descriptors.slice(0, 1_000).flatMap((descriptor) => {
        const parsed = parseHttpUrl(descriptor?.url);
        return parsed ? [{ ...descriptor, url: parsed.href }] : [];
      }),
      { stale: true },
    );
  }
}

module.exports = { DownloadQueue };

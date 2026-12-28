"use strict";

const SLICE_BYTES = 64 * 1024;

// One limit that every stream of the same download shares.
class RateLimiter {
  constructor(kilobytesPerSecond) {
    this.bytesPerMs = (Number(kilobytesPerSecond) * 1024) / 1000;
    this.freeAt = 0;
  }

  async take(bytes) {
    const now = Date.now();
    this.freeAt = Math.max(this.freeAt, now) + bytes / this.bytesPerMs;
    await new Promise((resolve) => setTimeout(resolve, this.freeAt - now));
  }
}

async function* limitRate(source, limiter) {
  for await (const chunk of source) {
    for (let offset = 0; offset < chunk.length; offset += SLICE_BYTES) {
      const slice = chunk.subarray(offset, offset + SLICE_BYTES);
      await limiter.take(slice.length);
      yield slice;
    }
  }
}

module.exports = { limitRate, RateLimiter };

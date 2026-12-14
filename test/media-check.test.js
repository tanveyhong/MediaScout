"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const ffmpegPath = require("ffmpeg-static");
const { probeMedia } = require("../src/capture-bridge");
const { hasMediaData } = require("../src/media-check");

test("tells a playable fragment from one that holds only headers", async () => {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "media-scout-check-"),
  );
  try {
    const full = path.join(directory, "full.mp4");
    const headers = path.join(directory, "headers.mp4");
    execFileSync(ffmpegPath, [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=d=1:s=160x120",
      "-movflags",
      "+frag_keyframe+empty_moov+default_base_moof",
      full,
    ]);
    const bytes = fs.readFileSync(full);
    fs.writeFileSync(headers, bytes.subarray(0, bytes.indexOf("moof") - 4));

    assert.equal(await hasMediaData(ffmpegPath, full), true);
    assert.equal(await hasMediaData(ffmpegPath, headers), false);
    assert.equal((await probeMedia(full, "")).empty, false);
    assert.equal((await probeMedia(headers, "")).empty, true);
  } finally {
    fs.rmSync(directory, { force: true, recursive: true });
  }
});

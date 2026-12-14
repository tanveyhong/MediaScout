"use strict";

const { execFile } = require("node:child_process");

// Goes after the input: reads one video frame and one audio frame. A file or
// stream holding only headers still reports its codecs, but yields neither.
const READ_ONE_FRAME = Object.freeze([
  "-map",
  "0:v:0?",
  "-map",
  "0:a:0?",
  "-c",
  "copy",
  "-frames:v",
  "1",
  "-frames:a",
  "1",
  "-f",
  "null",
  "-",
]);
const NOTHING_READ = /Output file is empty/i;

function hasMediaData(ffmpegPath, filePath) {
  return new Promise((resolve) => {
    execFile(
      ffmpegPath,
      ["-hide_banner", "-i", filePath, ...READ_ONE_FRAME],
      { timeout: 30_000, windowsHide: true },
      (error, _stdout, stderr) => resolve(!error && !NOTHING_READ.test(stderr)),
    );
  });
}

module.exports = { hasMediaData, NOTHING_READ, READ_ONE_FRAME };

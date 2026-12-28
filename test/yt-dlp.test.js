"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { mp4Format, ytDlpCommand, youtubeFormat } = require("../src/yt-dlp");

test("gives yt-dlp this app as its JavaScript runtime", () => {
  const { args, options } = ytDlpCommand(["--newline", "https://example.com/"]);
  assert.deepEqual(args, [
    "--js-runtimes",
    `node:${process.execPath}`,
    "--newline",
    "https://example.com/",
  ]);
  assert.equal(options.env.ELECTRON_RUN_AS_NODE, "1");
  // Windows names it `Path`, and only process.env ignores the case.
  const pathKey = Object.keys(options.env).find(
    (key) => key.toUpperCase() === "PATH",
  );
  assert.equal(options.env[pathKey], process.env.PATH);
});

test("applies the quality preferences to the YouTube format", () => {
  const format = youtubeFormat({ maxHeight: 720, preferH264: true });
  assert.match(format, /^bv\*\[ext=mp4\]\[vcodec\^=avc1\]\[height<=720\]\+/);
  assert.match(format, /\/b\[ext=mp4\]\[height<=720\]\/b$/);
  assert.doesNotMatch(youtubeFormat({ preferH264: false }), /avc1|height/);
});

test("prefers stereo AAC over surround tracks", () => {
  assert.ok(
    mp4Format().includes(
      "+(ba[ext=m4a][acodec^=mp4a][audio_channels<=?2]/ba[ext=m4a])/",
    ),
  );
  assert.equal(
    youtubeFormat({ audioOnly: true }),
    "ba[audio_channels<=?2]/ba/b",
  );
});

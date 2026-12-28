"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  cleanUpTemporaryFiles,
  fileFingerprint,
  UNFINISHED,
} = require("../src/temporary-files");

const HOUR = 60 * 60 * 1000;

function folder(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ms-temp-"));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  return directory;
}

function writeAged(file, content, ageMs, now) {
  fs.writeFileSync(file, content);
  const time = new Date(now - ageMs);
  fs.utimesSync(file, time, time);
}

test("deletes old leftovers, and lists newer unfinished downloads", (t) => {
  const directory = folder(t);
  const now = Date.now();
  const old = path.join(directory, "old.mp4.working");
  const recent = path.join(directory, "recent.mp4.working");
  const other = path.join(directory, "keep.txt");
  writeAged(old, "x", 48 * HOUR, now);
  writeAged(`${old}.json`, "{}", 48 * HOUR, now);
  writeAged(recent, "x", HOUR, now);
  fs.writeFileSync(
    `${recent}.json`,
    JSON.stringify({ pageUrl: "https://page.example/" }),
  );
  writeAged(other, "x", 48 * HOUR, now);

  const recoverable = cleanUpTemporaryFiles(
    [
      {
        directory,
        matches: (name) => UNFINISHED.test(name),
        maxAge: 24 * HOUR,
      },
      { directory: path.join(directory, "missing"), matches: () => true },
    ],
    now,
  );
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(`${old}.json`), false);
  assert.equal(fs.existsSync(other), true);
  assert.equal(recoverable.length, 1);
  assert.equal(recoverable[0].name, "recent.mp4.working");
  assert.equal(recoverable[0].path, recent);
  assert.equal(recoverable[0].pageUrl, "https://page.example/");
});

test("tells copies of a file apart from different files", (t) => {
  const directory = folder(t);
  const write = (name, content) => {
    const file = path.join(directory, name);
    fs.writeFileSync(file, content);
    return file;
  };
  const large = Buffer.alloc(600 * 1024, 7);
  const first = fileFingerprint(write("a.mp4", large));
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(fileFingerprint(write("b.mp4", large)), first);
  const changed = Buffer.from(large);
  changed[changed.length - 1] = 8;
  assert.notEqual(fileFingerprint(write("c.mp4", changed)), first);
  assert.notEqual(fileFingerprint(write("tiny.mp4", "x")), "");
  assert.equal(fileFingerprint(path.join(directory, "missing.mp4")), "");
});

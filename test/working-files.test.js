"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { isWorkingFile, removeWorkingFiles } = require("../src/working-files");

const ID = "0f8b6c1e-1234-4abc-9def-0123456789ab";
const OTHER_ID = "1f8b6c1e-1234-4abc-9def-0123456789ab";

test("recognizes working files, including the ones yt-dlp adds", () => {
  for (const name of [
    `Clip.mp4.${ID}.working`,
    `Clip.mp4.${ID}.working.mp4`,
    `Clip.mp4.${ID}.working.f137.mp4.part`,
    `Clip.mp4.${ID}.working.mp4.ytdl`,
  ]) {
    assert.equal(isWorkingFile(name), true, name);
  }
});

test("leaves the user's own files alone", () => {
  for (const name of [
    "Clip.mp4",
    "essay.working.mp4",
    "essay.working",
    "movie.mp4.part",
    `${ID}.mp4`,
  ]) {
    assert.equal(isWorkingFile(name), false, name);
  }
});

test("removes one download's working files and nothing else", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "working-files-"));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  const kept = [
    "Clip.mp4",
    `Clip.mp4.${OTHER_ID}.working.f137.mp4.part`,
    "essay.working.mp4",
  ];
  for (const name of [
    ...kept,
    `Clip.mp4.${ID}.working.f137.mp4.part`,
    `Clip.mp4.${ID}.working.f140.m4a`,
    `Clip.mp4.${ID}.working.mp4.json`,
  ]) {
    fs.writeFileSync(path.join(directory, name), "x");
  }
  const removed = await removeWorkingFiles(
    path.join(directory, `Clip.mp4.${ID}.working.mp4`),
  );
  assert.equal(removed, true);
  assert.deepEqual(fs.readdirSync(directory).sort(), [...kept].sort());
});

test("never removes anything for a path that is not a working file", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "working-files-"));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  fs.writeFileSync(path.join(directory, "Clip.mp4"), "x");
  await removeWorkingFiles(path.join(directory, "Clip.mp4"));
  assert.deepEqual(fs.readdirSync(directory), ["Clip.mp4"]);
});

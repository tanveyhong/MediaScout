"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { ytDlpCommand } = require("../src/yt-dlp");
const { YtDlpUpdater } = require("../src/yt-dlp-updater");

const extension = process.platform === "win32" ? ".exe" : "";

// Stands in for yt-dlp: each "binary" is a text file holding its version.
function setup(t, { bundled = "2026.08.19", latest = "2026.12.12" } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yt-dlp-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const bundledPath = path.join(root, `bundled${extension}`);
  const directory = path.join(root, "updates");
  fs.writeFileSync(bundledPath, bundled);
  const run = async (file, args) => {
    if (args[0] === "--version") return fs.readFileSync(file, "utf8");
    if (latest instanceof Error) throw latest;
    fs.writeFileSync(file, latest);
    return "";
  };
  const create = () => new YtDlpUpdater({ bundledPath, directory, run });
  const files = () => fs.readdirSync(directory).sort();
  return { bundledPath, create, directory, files };
}

test("installs a newer version and uses it from then on", async (t) => {
  const { bundledPath, create, files } = setup(t);
  const updater = create();
  await updater.start();
  assert.equal(updater.version, "2026.08.19");
  assert.equal(updater.isDue(), true);
  assert.deepEqual(await updater.check(), {
    ok: true,
    updated: true,
    version: "2026.12.12",
  });
  assert.equal(updater.isDue(), false);
  assert.match(ytDlpCommand([]).command, /yt-dlp-2026\.12\.12/);
  assert.equal(fs.readFileSync(bundledPath, "utf8"), "2026.08.19");
  assert.deepEqual(files(), ["last-check", `yt-dlp-2026.12.12${extension}`]);

  const restarted = create();
  await restarted.start();
  assert.equal(restarted.version, "2026.12.12");
});

test("keeps the current version when an update fails", async (t) => {
  const { bundledPath, create, files } = setup(t, {
    latest: new Error("Checksum mismatch"),
  });
  const updater = create();
  await updater.start();
  assert.equal((await updater.check()).ok, false);
  assert.equal(ytDlpCommand([]).command, bundledPath);
  assert.equal(updater.isDue(), true);
  assert.deepEqual(files(), []);
});

test("returns to the bundled version once an app update has a newer one", async (t) => {
  const { bundledPath, create, directory, files } = setup(t, {
    bundled: "2027.01.02",
  });
  fs.mkdirSync(directory);
  const old = path.join(directory, `yt-dlp-2026.12.12${extension}`);
  fs.writeFileSync(old, "2026.12.12");
  const updater = create();
  await updater.start();
  assert.equal(ytDlpCommand([]).command, bundledPath);
  assert.deepEqual(files(), []);
});

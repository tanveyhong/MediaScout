"use strict";

const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { compareVersions } = require("./versions");
const { setYtDlpPath } = require("./yt-dlp");

const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const EXTENSION = process.platform === "win32" ? ".exe" : "";
const INSTALLED = /^yt-dlp-(\d{4}(?:\.\d+)+)(?:\.exe)?$/;

function runBinary(file, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, windowsHide: true }, (error, stdout) =>
      error ? reject(error) : resolve(stdout.trim()),
    );
  });
}

// Keeps a newer yt-dlp than the bundled one in the user data folder. yt-dlp's
// own updater does the download, and it checks the release's SHA-256 checksum.
// It runs on a copy, so a failed update never touches the one in use.
class YtDlpUpdater {
  constructor({ bundledPath, directory, log = () => {}, run = runBinary }) {
    Object.assign(this, { bundledPath, directory, log, run });
    this.version = "";
    this.checking = null;
    this.path = bundledPath;
  }

  use(file, version) {
    this.path = file;
    this.version = version;
    setYtDlpPath(file);
  }

  async versionOf(file) {
    const version = await this.run(file, ["--version"], 60_000);
    if (!/^\d{4}(?:\.\d+)+$/.test(version)) {
      throw new Error("yt-dlp reported no version.");
    }
    return version;
  }

  installed() {
    let names = [];
    try {
      names = fs.readdirSync(this.directory);
    } catch {
      // Nothing has been downloaded yet.
    }
    return names
      .map((name) => ({ name, version: name.match(INSTALLED)?.[1] }))
      .filter(({ version }) => version)
      .sort((left, right) => compareVersions(right.version, left.version))
      .map(({ name, version }) => ({
        file: path.join(this.directory, name),
        version,
      }));
  }

  // Picks the newest copy, which is the bundled one after some app updates.
  async start() {
    const [newest] = this.installed();
    if (newest) this.use(newest.file, newest.version);
    try {
      const bundled = await this.versionOf(this.bundledPath);
      if (!newest || compareVersions(bundled, newest.version) >= 0) {
        this.use(this.bundledPath, bundled);
      }
    } catch (error) {
      this.log("error", "yt-dlp-version-failed", { message: error.message });
    }
    this.removeUnused();
  }

  removeUnused() {
    let names = [];
    try {
      names = fs.readdirSync(this.directory);
    } catch {
      return;
    }
    for (const name of names) {
      const file = path.join(this.directory, name);
      if (file === this.path || !/^(?:yt-dlp-|update-)/.test(name)) continue;
      try {
        fs.rmSync(file, { force: true });
      } catch {
        // Still running a download; removed next time.
      }
    }
  }

  isDue() {
    try {
      const { mtimeMs } = fs.statSync(path.join(this.directory, "last-check"));
      return Date.now() - mtimeMs > CHECK_INTERVAL_MS;
    } catch {
      return true;
    }
  }

  check() {
    this.checking ??= this.update().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  async update() {
    fs.mkdirSync(this.directory, { recursive: true });
    const candidate = path.join(
      this.directory,
      `update-${crypto.randomUUID()}${EXTENSION}`,
    );
    try {
      fs.copyFileSync(this.path, candidate);
      await this.run(
        candidate,
        ["--ignore-config", "--update-to", "stable"],
        300_000,
      );
      const version = await this.versionOf(candidate);
      fs.writeFileSync(path.join(this.directory, "last-check"), "");
      if (this.version && compareVersions(version, this.version) <= 0) {
        return { ok: true, updated: false, version: this.version };
      }
      const file = path.join(this.directory, `yt-dlp-${version}${EXTENSION}`);
      fs.renameSync(candidate, file);
      this.use(file, version);
      this.log("info", "yt-dlp-updated", { version });
      return { ok: true, updated: true, version };
    } catch (error) {
      this.log("error", "yt-dlp-update-failed", { message: error.message });
      return { ok: false, updated: false, version: this.version };
    } finally {
      this.removeUnused();
    }
  }
}

module.exports = { YtDlpUpdater };

"use strict";

const { execFile } = require("node:child_process");
const path = require("node:path");
const { unpackedBinaryPath } = require("./binary-path");

const BUNDLED_YT_DLP_PATH = unpackedBinaryPath(
  path.join(
    path.dirname(require.resolve("@distube/yt-dlp")),
    "..",
    "bin",
    process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp",
  ),
);

let ytDlpPath = BUNDLED_YT_DLP_PATH;

function setYtDlpPath(file) {
  ytDlpPath = file;
}

// YouTube also offers surround tracks, which are larger and which many players
// cannot decode, so those are only a last resort.
const M4A_AUDIO = "(ba[ext=m4a][acodec^=mp4a][audio_channels<=?2]/ba[ext=m4a])";

// yt-dlp needs a JavaScript runtime to see every YouTube format. Electron acts
// as Node.js when ELECTRON_RUN_AS_NODE is set, so the app can be that runtime.
function ytDlpCommand(args) {
  return {
    args: ["--js-runtimes", `node:${process.execPath}`, ...args],
    command: ytDlpPath,
    options: {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      windowsHide: true,
    },
  };
}

// Has yt-dlp describe a page, or list a playlist when playlistEnd is given.
function ytDlpJson(url, options = {}, { timeout = 30_000 } = {}) {
  const {
    args,
    command,
    options: spawnOptions,
  } = ytDlpCommand([
    "--dump-single-json",
    "--no-warnings",
    ...(options.playlistEnd
      ? ["--flat-playlist", "--playlist-end", String(options.playlistEnd)]
      : ["--no-playlist", "--skip-download"]),
    ...(options.format ? ["--format", options.format] : []),
    ...(options.cookies ? ["--cookies", options.cookies] : []),
    url,
  ]);
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { ...spawnOptions, maxBuffer: 32 * 1024 * 1024, timeout },
      (error, stdout, stderr) => {
        if (error) {
          reject(
            new Error(
              error.killed ? "Timed out." : stderr.trim() || error.message,
            ),
          );
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch (parseError) {
          reject(parseError);
        }
      },
    );
  });
}

function mp4Format({ height = 0, maxHeight = 0, preferH264 = true } = {}) {
  if (height) {
    // One the user picked, so its height matters more than its codec.
    const exact = `bv*[ext=mp4][height=${Number(height)}]`;
    return (
      (preferH264 ? `${exact}[vcodec^=avc1]+${M4A_AUDIO}/` : "") +
      `${exact}+${M4A_AUDIO}/` +
      mp4Format({ maxHeight: height, preferH264 })
    );
  }
  const limit = maxHeight ? `[height<=${Number(maxHeight)}]` : "";
  const codec = preferH264 ? "[vcodec^=avc1]" : "";
  return (
    `bv*[ext=mp4]${codec}${limit}+${M4A_AUDIO}/` +
    `bv*[ext=mp4]${limit}+${M4A_AUDIO}/b[ext=mp4]${limit}/b`
  );
}

function youtubeFormat(preferences) {
  return preferences.audioOnly
    ? "ba[audio_channels<=?2]/ba/b"
    : mp4Format(preferences);
}

module.exports = {
  BUNDLED_YT_DLP_PATH,
  mp4Format,
  setYtDlpPath,
  ytDlpCommand,
  ytDlpJson,
  youtubeFormat,
};

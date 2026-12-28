"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { ffmpegInput } = require("./media-headers");
const { removeWorkingFiles } = require("./working-files");

const TIMEOUT_MS = 180_000;

// Converts the first minute of media that Chromium cannot play itself.
function createPreviews({ directory, ffmpegPath, mediaSource, spawnChild }) {
  const conversions = new Map();

  function outputPathFor(url, audioUrl) {
    const name = crypto
      .createHash("sha256")
      .update(`${url}\n${audioUrl}`)
      .digest("hex")
      .slice(0, 24);
    fs.mkdirSync(directory, { recursive: true });
    return path.join(directory, `${name}.mp4`);
  }

  async function convert(outputPath, urls, refererOf) {
    const inputs = await Promise.all(
      urls.map(async (url) => {
        const referer = refererOf(url);
        const [source] = await mediaSource([url], referer, { limited: false });
        return ffmpegInput(source, referer);
      }),
    );
    const temporaryPath = `${outputPath}.${crypto.randomUUID()}.working`;
    const child = spawnChild(
      ffmpegPath,
      [
        "-y",
        ...inputs.flat(),
        "-map",
        "0:v:0?",
        "-map",
        urls.length > 1 ? "1:a:0?" : "0:a:0?",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-t",
        "60",
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        temporaryPath,
      ],
      { windowsHide: true },
    );
    const timeout = setTimeout(() => child.kill(), TIMEOUT_MS);
    const code = await new Promise((resolve) => {
      child.once("error", () => resolve(-1));
      child.once("exit", resolve);
    });
    clearTimeout(timeout);
    try {
      if (code !== 0) throw new Error("The preview could not be converted.");
      fs.renameSync(temporaryPath, outputPath);
      return { ok: true, url: pathToFileURL(outputPath).href };
    } catch {
      removeWorkingFiles(temporaryPath);
      return {
        ok: false,
        message: "Preview unavailable. You can still save the media.",
      };
    }
  }

  return {
    async convert(url, audioUrl, refererOf) {
      const outputPath = outputPathFor(url, audioUrl);
      if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) {
        return { ok: true, url: pathToFileURL(outputPath).href };
      }
      if (!conversions.has(outputPath)) {
        conversions.set(
          outputPath,
          convert(outputPath, [url, audioUrl].filter(Boolean), refererOf),
        );
      }
      try {
        return await conversions.get(outputPath);
      } finally {
        conversions.delete(outputPath);
      }
    },
  };
}

module.exports = { createPreviews };

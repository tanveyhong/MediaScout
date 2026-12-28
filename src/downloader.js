"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  PROGRESS_ARGUMENTS,
  watchFfmpegProgress,
} = require("./ffmpeg-progress");
const { failureReason } = require("./failure-reason");
const { availablePath, downloadFilename } = require("./filenames");
const { linksOf } = require("./fresh-links");
const { eachLine } = require("./lines");
const { hasMediaData } = require("./media-check");
const { ffmpegInput, refererFor, USER_AGENT } = require("./media-headers");
const { isAudioUrl } = require("./policy");
const { removeWorkingFiles } = require("./working-files");
const { ytDlpCommand, youtubeFormat } = require("./yt-dlp");

const MP4_OUTPUT = Object.freeze(["-movflags", "+faststart", "-f", "mp4"]);
const MP3_OUTPUT = Object.freeze([
  "-map",
  "0:a:0",
  "-vn",
  "-c:a",
  "libmp3lame",
  "-q:a",
  "2",
  "-f",
  "mp3",
]);

function hlsInput(url, pageUrl) {
  const flixCloud = /(?:^|\.)flixcloud\.cc$/i.test(new URL(url).hostname);
  return [
    "-user_agent",
    USER_AGENT,
    "-referer",
    pageUrl || url,
    ...(flixCloud
      ? [
          "-headers",
          "Accept: */*\r\n" +
            "Origin: https://flixcloud.cc\r\n" +
            "Referer: https://flixcloud.cc/\r\n" +
            "Sec-Fetch-Dest: empty\r\n" +
            "Sec-Fetch-Mode: cors\r\n" +
            "Sec-Fetch-Site: same-site\r\n" +
            `User-Agent: ${USER_AGENT}\r\n`,
        ]
      : []),
    "-i",
    url,
  ];
}

function watchYtDlpProgress(child, onProgress) {
  eachLine(child.stdout, (line) => {
    const match = line.match(
      /MEDIA_SCOUT_PROGRESS:\s*([\d.]+)%\|([^|]*)\|([^|]*)/,
    );
    if (!match) return;
    onProgress({
      eta: match[3].trim(),
      percent: Number(match[1]),
      speed: match[2].trim(),
    });
  });
}

function processEnd(child) {
  return new Promise((resolve) => {
    child.once("error", () => resolve(-1));
    child.once("exit", resolve);
  });
}

// Every download that ffmpeg or yt-dlp does. `handles` maps the URL of each one
// in progress to its process, which is what Cancel stops.
function createDownloader({
  ffmpegPath,
  getDirectory,
  getPreferences,
  handles,
  log,
  mediaSource,
  send,
  spawnChild,
}) {
  const isAudioOnly = (descriptor) =>
    descriptor.audioOnly ?? getPreferences().audioOnly;

  const filenameFor = ({ pageUrl, title }, extension) =>
    downloadFilename({
      extension,
      pageUrl,
      template: getPreferences().filenameTemplate,
      title,
    });

  // Runs one process that writes to a working file, then moves the finished
  // file into place.
  async function saveWith(
    descriptor,
    { extension, phase, start, verify = false, watch },
  ) {
    const { pageUrl = "", title = "", url } = descriptor;
    const directory = getDirectory();
    const wantedName = filenameFor(descriptor, extension);
    let outputPath = availablePath(directory, wantedName);
    let filename = path.basename(outputPath);
    const temporaryPath = `${outputPath}.${crypto.randomUUID()}.working${extension}`;
    fs.writeFileSync(
      `${temporaryPath}.json`,
      JSON.stringify({ pageUrl, sourceUrl: url, title }, null, 2),
    );
    send("download:started", { filename, url });

    const child = start(temporaryPath);
    child.temporaryPath = temporaryPath;
    handles.set(url, child);
    let errorOutput = "";
    child.stderr?.on("data", (chunk) => {
      errorOutput = (errorOutput + chunk).slice(-4_000);
    });
    if (phase) {
      send("download:progress", {
        percent: 0,
        phase,
        state: "progressing",
        url,
      });
    }
    watch(child, (progress) =>
      send("download:progress", { ...progress, state: "progressing", url }),
    );

    const code = await processEnd(child);
    let saved = false;
    if (
      code === 0 &&
      fs.existsSync(temporaryPath) &&
      // ffmpeg reports success even when the sources held no media.
      (!verify || (await hasMediaData(ffmpegPath, temporaryPath)))
    ) {
      try {
        // Another download may have taken the name in the meantime.
        outputPath = availablePath(directory, wantedName);
        fs.renameSync(temporaryPath, outputPath);
        filename = path.basename(outputPath);
        saved = true;
      } catch (error) {
        errorOutput = error.message;
      }
    }
    const state = saved
      ? "completed"
      : child.cancelled
        ? "cancelled"
        : "interrupted";
    removeWorkingFiles(temporaryPath);
    if (state === "interrupted") {
      log("error", "download-failed", { pageUrl, stderr: errorOutput, url });
    }
    handles.delete(url);
    return {
      errorOutput,
      filename,
      outputPath,
      reason: state === "interrupted" ? failureReason(errorOutput) : undefined,
      state,
    };
  }

  function saveWithFfmpeg(descriptor, { arguments: args, extension, phase }) {
    return saveWith(descriptor, {
      extension,
      phase,
      start: (temporaryPath) =>
        spawnChild(
          ffmpegPath,
          ["-y", ...PROGRESS_ARGUMENTS, ...args, temporaryPath],
          { windowsHide: true },
        ),
      verify: true,
      watch: watchFfmpegProgress,
    });
  }

  async function saveWithYtDlp(
    descriptor,
    { arguments: args, audioArguments },
  ) {
    const { speedLimitKbps } = getPreferences();
    const audioOnly = isAudioOnly(descriptor);
    const result = await saveWith(descriptor, {
      extension: audioOnly ? ".mp3" : ".mp4",
      start: (temporaryPath) => {
        const ytDlp = ytDlpCommand([
          "--no-playlist",
          "--no-warnings",
          "--force-overwrites",
          "--newline",
          "--progress-template",
          "MEDIA_SCOUT_PROGRESS:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s",
          ...(speedLimitKbps
            ? ["--limit-rate", `${Number(speedLimitKbps)}K`]
            : []),
          "--ffmpeg-location",
          path.dirname(ffmpegPath),
          ...(audioOnly
            ? ["--extract-audio", "--audio-format", "mp3"]
            : audioArguments),
          ...args,
          "--output",
          temporaryPath,
          descriptor.pageUrl,
        ]);
        return spawnChild(ytDlp.command, ytDlp.args, ytDlp.options);
      },
      watch: watchYtDlpProgress,
    });
    // yt-dlp always starts from a new link, so this is not about its age.
    if (result.reason?.code === "expired") {
      result.reason.message =
        "The site refused the download. Try again later, or update the video extractor in Diagnostics.";
    }
    return result;
  }

  async function saveAudio(descriptor) {
    const { pageUrl, type } = descriptor;
    const { audioUrl, url } = linksOf(descriptor);
    let input;
    if (type === "hls") {
      input = hlsInput(url, pageUrl);
    } else {
      const referer = refererFor(pageUrl, Boolean(audioUrl));
      const [source] = await mediaSource([audioUrl || url], referer);
      input = ffmpegInput(source, referer);
    }
    return saveWithFfmpeg(descriptor, {
      arguments: [...input, ...MP3_OUTPUT],
      extension: ".mp3",
      phase: "Saving audio",
    });
  }

  async function saveMerged(descriptor) {
    const referer = refererFor(descriptor.pageUrl, true);
    const { audioUrl, url } = linksOf(descriptor);
    const sources = await mediaSource([url, audioUrl], referer);
    return saveWithFfmpeg(descriptor, {
      arguments: [
        ...sources.flatMap((source) => ffmpegInput(source, referer)),
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-shortest",
        ...MP4_OUTPUT,
      ],
      extension: ".mp4",
      phase: "Merging video and audio",
    });
  }

  function saveHls(descriptor) {
    const { pageUrl } = descriptor;
    const { subtitleUrl, url } = linksOf(descriptor);
    return saveWithFfmpeg(descriptor, {
      arguments: [
        ...hlsInput(url, pageUrl),
        ...(subtitleUrl ? ["-i", subtitleUrl] : []),
        "-map",
        "0:v?",
        "-map",
        "0:a?",
        ...(subtitleUrl ? ["-map", "1:0?"] : []),
        "-c",
        "copy",
        ...(subtitleUrl ? ["-c:s", "mov_text"] : []),
        "-bsf:a",
        "aac_adtstoasc",
        ...MP4_OUTPUT,
      ],
      extension: ".mp4",
      phase: "Downloading HLS playlist",
    });
  }

  async function saveYouTube(descriptor) {
    const { height, subtitle } = descriptor;
    const audioOnly = isAudioOnly(descriptor);
    const save = (subtitleArguments) =>
      saveWithYtDlp(descriptor, {
        arguments: [
          "--format",
          youtubeFormat({ ...getPreferences(), audioOnly, height }),
          ...subtitleArguments,
        ],
        audioArguments: ["--merge-output-format", "mp4"],
      });
    if (audioOnly || !subtitle) return save([]);
    const result = await save([
      ...(subtitle.auto ? ["--write-auto-subs"] : []),
      "--embed-subs",
      "--sub-format",
      "srt/vtt/best",
      "--sub-langs",
      subtitle.code,
    ]);
    // yt-dlp gives up on the whole video when only the subtitles fail.
    if (
      result.state !== "interrupted" ||
      !/subtitle/i.test(result.errorOutput)
    ) {
      return result;
    }
    send("app:notice", {
      message: "The subtitles are unavailable, so saving without them.",
    });
    return save([]);
  }

  return {
    filenameFor,
    // Returns null for a plain file, which the browser downloads itself.
    save(descriptor) {
      const { type } = descriptor;
      if (type === "youtube") return saveYouTube(descriptor);
      if (isAudioOnly(descriptor) && !isAudioUrl(linksOf(descriptor).url)) {
        return saveAudio(descriptor);
      }
      if (type === "merge") return saveMerged(descriptor);
      if (type === "hls") return saveHls(descriptor);
      return null;
    },
  };
}

module.exports = { createDownloader };

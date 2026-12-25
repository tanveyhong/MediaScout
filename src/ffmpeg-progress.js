"use strict";

// Makes ffmpeg write machine-readable progress to stdout.
const PROGRESS_ARGUMENTS = Object.freeze(["-progress", "pipe:1", "-nostats"]);

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return "";
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const remaining = total % 60;
  return `${minutes}:${String(remaining).padStart(2, "0")}`;
}

function eachLine(stream, onLine) {
  let pending = "";
  stream?.setEncoding("utf8");
  stream?.on("data", (chunk) => {
    const lines = (pending + chunk).split(/\r?\n|\r/);
    pending = lines.pop();
    for (const line of lines) onLine(line);
  });
}

function watchFfmpegProgress(child, onProgress) {
  let durationSeconds = 0;
  let values = {};
  eachLine(child.stderr, (line) => {
    const duration = line.match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/i);
    if (!duration) return;
    durationSeconds = Math.max(
      durationSeconds,
      Number(duration[1]) * 3600 +
        Number(duration[2]) * 60 +
        Number(duration[3]),
    );
  });
  eachLine(child.stdout, (line) => {
    const separator = line.indexOf("=");
    if (separator < 1) return;
    values[line.slice(0, separator)] = line.slice(separator + 1).trim();
    if (!values.progress) return;
    const { out_time_ms: elapsed, progress, speed: rawSpeed } = values;
    values = {};
    if (progress !== "continue") return;
    // Despite its name, out_time_ms is in microseconds. It is "N/A" at first.
    const elapsedSeconds = Math.max(0, Number(elapsed) / 1_000_000 || 0);
    const speed = Number.parseFloat(rawSpeed);
    onProgress({
      eta:
        speed > 0 && durationSeconds && elapsedSeconds
          ? formatDuration((durationSeconds - elapsedSeconds) / speed)
          : "",
      percent: durationSeconds
        ? Math.min(99.9, (elapsedSeconds / durationSeconds) * 100)
        : 0,
      speed: Number.isFinite(speed) ? `${speed.toFixed(1)}x` : "",
    });
  });
}

module.exports = { PROGRESS_ARGUMENTS, watchFfmpegProgress };

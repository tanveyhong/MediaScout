"use strict";

// "0:01:02.5" as WebVTT wants it: "00:01:02.500".
function subtitleTimestamp(value) {
  const match = String(value)
    .trim()
    .match(/^(\d+):(\d{2}):(\d{2})[.,](\d+)$/);
  if (!match) return value;
  return `${match[1].padStart(2, "0")}:${match[2]}:${match[3]}.${match[4].padEnd(3, "0").slice(0, 3)}`;
}

// The player only reads WebVTT, so SRT and ASS subtitles are converted.
function subtitleToVtt(source, format = "") {
  if (/^webvtt/i.test(source.trim())) return source;
  if (format === "ass" || /^\s*\[Script Info\]/i.test(source)) {
    const cues = [];
    for (const line of source.split(/\r?\n/)) {
      if (!line.startsWith("Dialogue:")) continue;
      const fields = line.slice(9).split(",");
      if (fields.length < 10) continue;
      const start = subtitleTimestamp(fields[1]);
      const end = subtitleTimestamp(fields[2]);
      const text = fields
        .slice(9)
        .join(",")
        .replace(/\{[^}]*\}/g, "")
        .replace(/\\N/gi, "\n")
        .replace(/\\h/gi, " ")
        .trim();
      if (text) cues.push(`${start} --> ${end}\n${text}`);
    }
    return `WEBVTT\n\n${cues.join("\n\n")}\n`;
  }
  return `WEBVTT\n\n${source.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2")}`;
}

module.exports = { subtitleToVtt };

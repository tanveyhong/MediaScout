"use strict";

const { spawn } = require("node:child_process");
const { unpackedBinaryPath } = require("../binary-path");
const ffmpegPath = unpackedBinaryPath(require("ffmpeg-static"));
const { NOTHING_READ, READ_ONE_FRAME } = require("../media-check");

const IMAGE_CODECS = /^(?:mjpeg|png|webp|gif|bmp|tiff)$/i;
const H264 = /^(?:h264|avc)/i;

// What FFmpeg finds in a link: its codecs, size and length, and whether it
// held anything at all.
function probeMedia(url, pageUrl) {
  return new Promise((resolve) => {
    let stderr = "";
    const child = spawn(
      ffmpegPath,
      [
        "-hide_banner",
        ...(/^https?:/i.test(url)
          ? [
              "-headers",
              `Referer: ${pageUrl}\r\nUser-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)\r\n`,
            ]
          : []),
        "-i",
        url,
        ...READ_ONE_FRAME,
      ],
      { windowsHide: true },
    );
    const timeout = setTimeout(() => child.kill(), 12_000);
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 64_000) stderr += chunk.toString();
    });
    child.once("error", () => {
      clearTimeout(timeout);
      resolve({ audioCodec: "", duration: "", url, videoCodec: "" });
    });
    child.once("exit", () => {
      clearTimeout(timeout);
      const video = stderr.match(/Video:\s*([^,\s]+)/i);
      const audio = stderr.match(/Audio:\s*([^,\s]+)/i);
      const dimensions = stderr.match(/(\d{2,5})x(\d{2,5})/);
      const duration = stderr.match(/Duration:\s*([0-9:.]+)/i);
      resolve({
        audioCodec: audio?.[1]?.toLowerCase() || "",
        duration: duration?.[1] || "",
        empty: NOTHING_READ.test(stderr),
        height: Number(dimensions?.[2]) || 0,
        url,
        videoCodec: video?.[1]?.toLowerCase() || "",
        width: Number(dimensions?.[1]) || 0,
      });
    });
  });
}

// The best of the probed links: H.264 with sound, then any video with sound,
// then H.264, then any video, then `fallback`. Pictures and empty links never
// count. A pick without sound takes it from an audio-only link, if any.
function pickPlayable(probes, fallback = null) {
  const playable = probes.filter(
    (probe) => !probe.empty && !IMAGE_CODECS.test(probe.videoCodec || ""),
  );
  const chosen =
    playable.find((probe) => H264.test(probe.videoCodec) && probe.audioCodec) ||
    playable.find((probe) => probe.videoCodec && probe.audioCodec) ||
    playable.find((probe) => H264.test(probe.videoCodec)) ||
    playable.find((probe) => probe.videoCodec) ||
    fallback;
  if (chosen && !chosen.audioCodec) {
    const audio = playable.find(
      (probe) => !probe.videoCodec && probe.audioCodec,
    );
    if (audio) {
      chosen.audioSourceUrl = audio.url;
      chosen.audioCodec = audio.audioCodec;
    }
  }
  return chosen;
}

module.exports = { pickPlayable, probeMedia };

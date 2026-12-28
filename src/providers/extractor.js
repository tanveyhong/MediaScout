"use strict";

const { pageFailureReason } = require("../failure-reason");
const { parseHttpUrl } = require("../policy");
const { mp4Format, ytDlpJson } = require("../yt-dlp");

// Pages yt-dlp looks up: YouTube, and Bilibili before its own API.

const byteSize = (format) =>
  Number(format?.filesize || format?.filesize_approx) || 0;
const isH264 = (format) => /^(?:avc|h264)/i.test(format.vcodec || "");

function codecName(vcodec) {
  if (/^av01/i.test(vcodec)) return "AV1";
  if (/^(?:hev|hvc|h265)/i.test(vcodec)) return "HEVC";
  return /^vp0?9/i.test(vcodec) ? "VP9" : "";
}

// The qualities on offer, best first. `chosen` is what the settings lead to, so
// it stands for its own height.
function qualityVariants(formats, chosen, audio, preferH264 = true) {
  const byHeight = new Map([[Number(chosen.height) || 0, chosen]]);
  // Formats come worst first, and only separate video can use the same audio.
  for (const format of audio ? formats || [] : []) {
    const height = Number(format.height) || 0;
    const current = byHeight.get(height);
    if (
      !height ||
      current === chosen ||
      format.ext !== "mp4" ||
      format.protocol !== "https" ||
      !/^(?!none)./.test(format.vcodec || "") ||
      (format.acodec && format.acodec !== "none") ||
      !parseHttpUrl(format.url) ||
      (preferH264 && current && isH264(current) && !isH264(format))
    ) {
      continue;
    }
    byHeight.set(height, format);
  }
  return [...byHeight]
    .sort(([left], [right]) => right - left)
    .map(([height, format]) => {
      const codec = codecName(format.vcodec);
      return {
        analysis: {
          height,
          videoCodec: format.vcodec || "",
          width: Number(format.width) || 0,
        },
        height,
        label: height
          ? `${height}p${codec ? ` · ${codec}` : ""}`
          : "Best available",
        size: byteSize(format) && byteSize(format) + byteSize(audio),
        url: format.url,
      };
    });
}

const languageNames = new Intl.DisplayNames(["en"], { type: "language" });

function languageName(code) {
  try {
    return languageNames.of(code) || code;
  } catch {
    return code;
  }
}

// YouTube's own subtitles, then the automatic ones in the spoken language. It
// also machine-translates those into some 150 more, which are left out.
function subtitleTracks(info) {
  const tracks = Object.entries(info.subtitles || {})
    .filter(([code]) => code !== "live_chat")
    .map(([code, formats]) => ({
      auto: false,
      code,
      language: formats?.find?.(({ name }) => name)?.name || languageName(code),
    }));
  const automatic = info.automatic_captions || {};
  const spoken =
    Object.keys(automatic).find((code) => code.endsWith("-orig")) ||
    (automatic[info.language] ? info.language : "");
  const language = spoken.replace(/-orig$/, "");
  if (spoken && !tracks.some(({ code }) => code === language)) {
    tracks.push({
      auto: true,
      code: spoken,
      language: `${languageName(language)} (automatic)`,
    });
  }
  return tracks;
}

async function resolveExtractorPage(
  pageUrl,
  { extractor = ytDlpJson, maxHeight, preferH264 },
) {
  try {
    const info = await extractor(
      pageUrl,
      {
        dumpSingleJson: true,
        format: mp4Format({ maxHeight, preferH264 }),
        noPlaylist: true,
        noWarnings: true,
        skipDownload: true,
      },
      { timeout: 30_000 },
    );
    const requested = [
      ...(info?.requested_formats || []),
      ...(info?.requested_downloads || []),
    ].filter((item) => parseHttpUrl(item?.url));
    const video =
      requested.find((item) => item?.vcodec && item.vcodec !== "none") ||
      (info?.vcodec && info.vcodec !== "none" && parseHttpUrl(info.url)
        ? info
        : null) ||
      requested.find(
        (item) =>
          parseHttpUrl(item?.url) &&
          (!item?.acodec || item.acodec === "none" || item?.vcodec !== "none"),
      );
    const audio =
      requested.find(
        (item) =>
          (!item?.vcodec || item.vcodec === "none") &&
          item?.acodec &&
          item.acodec !== "none",
      ) || null;
    if (!video?.url) {
      return {
        ok: false,
        reason: "The extractor did not expose a playable public video.",
      };
    }
    const height = Number(video.height) || 0;
    const variants = qualityVariants(info.formats, video, audio, preferH264);
    return {
      analysis: {
        audioCodec: audio?.acodec || video.acodec || "",
        audioSourceUrl: audio?.url || "",
        height,
        videoCodec: video.vcodec || "",
        width: Number(video.width) || 0,
      },
      candidateSizes: Object.fromEntries(
        variants.map((variant) => [variant.url, variant.size]),
      ),
      candidates: [video.url],
      ok: true,
      pageUrl,
      // The renderer only loads https images, and Bilibili reports http.
      thumbnail: String(
        info.thumbnail ||
          [...(info.thumbnails || [])].reverse().find((item) => item?.url)
            ?.url ||
          "",
      ).replace(/^http:\/\//i, "https://"),
      title: info.title || "",
      subtitles: new URL(pageUrl).hostname.endsWith("youtube.com")
        ? subtitleTracks(info)
        : [],
      variants,
    };
  } catch (error) {
    return {
      ok: false,
      reason: pageFailureReason(
        error.message,
        "The extractor could not resolve this page. It may be unsupported, private, restricted, or rate-limited.",
      ),
    };
  }
}

module.exports = { resolveExtractorPage };

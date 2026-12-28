"use strict";

const { classifyMedia, parseHttpUrl } = require("../policy");
const { pickPlayable } = require("./probe");

const HLS_TYPE = "application/vnd.apple.mpegurl";
const MAX_CAPTURED_LINKS = 16;
// Their media only plays with their Referer, so the player reads it through
// the bridge.
const REFERER_CHECKING_HOSTS = [
  "bilibili.com",
  "douyin.com",
  "youtube.com",
  "instagram.com",
];

const isM3u8 = (url) => /\.m3u8(?:$|[?#])/i.test(url);

// The links the extension saw play on a page, without blobs and repeats.
function capturedLinks(payload, mediaHint) {
  return [
    mediaHint.href,
    ...(Array.isArray(payload.mediaCandidates) ? payload.mediaCandidates : []),
  ]
    .map((url) => parseHttpUrl(url))
    .filter((url) => url && !["blob:", "data:"].includes(url.protocol))
    .map((url) => url.href)
    .filter((url, index, all) => index === all.indexOf(url))
    .slice(0, MAX_CAPTURED_LINKS);
}

// A playlist the page loaded, with each of its links made absolute.
function absolutePlaylist(manifestText, sourceUrl) {
  return String(manifestText)
    .replace(
      /URI="([^"]+)"/g,
      (_match, value) => `URI="${new URL(value, sourceUrl).href}"`,
    )
    .split(/\r?\n/)
    .map((line) =>
      line && !line.startsWith("#") ? new URL(line, sourceUrl).href : line,
    )
    .join("\n");
}

// Turns what the extension reports from a page into finds for the app: the
// media it saw play, when that plays, or else what the page resolver finds.
function createCaptureResolver({
  getResolverOptions,
  log,
  onCapture,
  probeMedia,
  proxies,
  resolvePublicPage,
}) {
  async function pickCapturedMedia(payload, page, mediaHint, isReanimePage) {
    const candidates = capturedLinks(payload, mediaHint);
    const probes = await Promise.all(
      candidates.map((url) => probeMedia(url, page.href)),
    );
    // Re:ANIME's HLS does not probe, but it is what plays there.
    const hlsUrl =
      isReanimePage && candidates.find((url) => classifyMedia(url).isHls);
    return pickPlayable(
      probes,
      hlsUrl
        ? { audioCodec: "", duration: "", url: hlsUrl, videoCodec: "" }
        : null,
    );
  }

  function capturedResult(media, page, payload) {
    return {
      analysis: media,
      candidateTypes:
        media && isM3u8(media.url) ? { [media.url]: HLS_TYPE } : {},
      candidates: media ? [media.url] : [],
      ok: Boolean(media),
      pageUrl: page.href,
      thumbnail: String(payload.thumbnail || ""),
      title: String(payload.title || ""),
      reason: media ? "" : "FlixCloud exposed no readable HLS media.",
    };
  }

  function useLocalManifest(resolved, entry) {
    const manifest = proxies.manifestUrl(entry);
    resolved.candidates = [manifest];
    resolved.candidateTypes = { [manifest]: HLS_TYPE };
  }

  // Re:ANIME encodes its playlists, and its subtitles need converting.
  function proxyReanime(resolved) {
    useLocalManifest(resolved, {
      manifestUrl: resolved.candidates[0],
      playlistKey: resolved.playlistKey,
    });
    resolved.subtitles = (resolved.subtitles || []).map((subtitle) => ({
      ...subtitle,
      url: proxies.subtitleUrl({
        format: subtitle.format,
        subtitleUrl: subtitle.url,
      }),
    }));
  }

  // The find for the app, from the first link the page resolved to.
  function findOf(resolved) {
    const parsed = parseHttpUrl(resolved.candidates[0]);
    if (!parsed) return null;
    const pageHost = new URL(resolved.pageUrl).hostname;
    let url = parsed.href;
    let variants = resolved.variants || [];
    if (
      REFERER_CHECKING_HOSTS.some((host) => pageHost.endsWith(host)) ||
      resolved.analysis?.audioSourceUrl
    ) {
      const sourceVariants = variants.length
        ? variants
        : [{ label: "Best available", size: 0, url: parsed.href }];
      variants = sourceVariants.map((variant) => ({
        ...variant,
        url: proxies.mediaUrl({ pageUrl: resolved.pageUrl, url: variant.url }),
      }));
      const chosen = sourceVariants.findIndex(
        (variant) => variant.url === parsed.href,
      );
      url = variants[Math.max(chosen, 0)]?.url || url;
      if (resolved.analysis?.audioSourceUrl) {
        resolved.analysis.audioUrl = proxies.mediaUrl(
          { pageUrl: resolved.pageUrl, url: resolved.analysis.audioSourceUrl },
          "audio.m4a",
        );
        delete resolved.analysis.audioSourceUrl;
      }
    }
    const isHls =
      resolved.candidateTypes?.[parsed.href] === HLS_TYPE ||
      isM3u8(parsed.href);
    return {
      allowed: true,
      analysis: resolved.analysis || null,
      detectedAt: new Date().toISOString(),
      extension: isHls ? ".m3u8" : ".mp4",
      hostname: parsed.hostname,
      mime: isHls ? HLS_TYPE : "video/mp4",
      pageHost,
      pageUrl: resolved.pageUrl,
      size: resolved.candidateSizes?.[parsed.href] || 0,
      source: "Public page resolver",
      subtitles: resolved.subtitles || [],
      thumbnail: resolved.thumbnail || "",
      title: resolved.title || "",
      variants,
      url,
    };
  }

  // The HTTP status and body to answer the extension with.
  return async function resolveCapture(payload) {
    log?.("info", "bridge-resolve-received", {
      hasManifest: /^\s*#EXTM3U/i.test(String(payload.manifestText || "")),
      mediaUrl: String(payload.mediaUrl || ""),
      pageUrl: String(payload.pageUrl || ""),
    });
    const page = parseHttpUrl(payload.pageUrl);
    const mediaHint = parseHttpUrl(payload.mediaUrl);
    const hasCapturedMedia = Boolean(page && mediaHint);
    const isReanimePage = Boolean(
      page && /(?:^|\.)reanime\.to$/i.test(page.hostname),
    );
    const captured = hasCapturedMedia
      ? await pickCapturedMedia(payload, page, mediaHint, isReanimePage)
      : null;
    // Captured links that probe as nothing playable fall back to the page
    // resolver, except on Re:ANIME where only the captured HLS is usable.
    const useCaptured = hasCapturedMedia && (captured || isReanimePage);
    let resolverOptions;
    let resolved;
    try {
      resolverOptions = useCaptured
        ? {}
        : await getResolverOptions(payload.pageUrl);
      resolved = useCaptured
        ? capturedResult(captured, page, payload)
        : await resolvePublicPage(payload.pageUrl, resolverOptions);
      if (
        resolved.ok &&
        isReanimePage &&
        captured &&
        /^\s*#EXTM3U/i.test(String(payload.manifestText || ""))
      ) {
        useLocalManifest(resolved, {
          manifestText: absolutePlaylist(payload.manifestText, captured.url),
        });
      }
    } finally {
      resolverOptions?.dispose?.();
    }
    if (!resolved.ok) return { body: resolved, status: 422 };
    if (
      resolved.provider === "reanime" &&
      resolved.playlistKey &&
      resolved.candidates[0]
    ) {
      proxyReanime(resolved);
    }
    const find = resolved.candidates.length ? findOf(resolved) : null;
    if (find) onCapture(find);
    return {
      body: { count: resolved.candidates.length, ok: true },
      status: 202,
    };
  };
}

module.exports = { createCaptureResolver };

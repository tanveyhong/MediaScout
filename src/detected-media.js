"use strict";

const path = require("node:path");
const { refererFor } = require("./media-headers");
const { classifyMedia, displayMime, parseHttpUrl } = require("./policy");

const HLS_TYPES = ["application/vnd.apple.mpegurl", "application/x-mpegurl"];
// Providers that may point at anything, so only media files are kept.
const GENERIC_PROVIDERS = new Set([
  "authorized-domain",
  "direct-media",
  "internet-archive",
  "public-content",
]);

function mediaKey(url) {
  const parsed = parseHttpUrl(url);
  return parsed ? `${parsed.hostname.toLowerCase()}${parsed.pathname}` : url;
}

// What tells one find apart from another.
function detectionKey(media) {
  const page = media.pageUrl ? parseHttpUrl(media.pageUrl) : null;
  // YouTube serves every video from the same path, so those go by page.
  const byPage =
    page &&
    (/(^|\.)youtube\.com$/i.test(page.hostname) ||
      media.source === "Public page resolver");
  if (!byPage) return mediaKey(media.url);
  const instagramPost =
    /(^|\.)instagram\.com$/i.test(page.hostname) &&
    (/\/(?:p|reel|reels|tv)\/[^/]+/i.test(page.pathname) ||
      page.searchParams.has("modal_id"));
  return instagramPost
    ? `page:${page.hostname.toLowerCase()}${page.pathname}:${mediaKey(media.url)}`
    : `page:${media.pageUrl}`;
}

// The links the app has found. Only these may be downloaded, copied or
// previewed, and each is fetched with the Referer its site expects.
class DetectedMedia {
  constructor() {
    this.hlsUrls = new Set();
    this.keys = new Set();
    this.referers = new Map();
    this.urls = new Set();
  }

  // False for something already found.
  add(media) {
    const key = detectionKey(media);
    if (this.keys.has(key)) return false;
    this.keys.add(key);
    const links = [
      media.url,
      media.analysis?.audioUrl,
      ...(media.subtitles || []).map((subtitle) => subtitle.url),
      ...(media.variants || []).map((variant) => variant.url),
    ].filter(Boolean);
    for (const url of links) this.urls.add(url);
    const referer = refererFor(
      media.pageUrl,
      Boolean(media.analysis?.audioUrl),
    );
    if (referer) {
      for (const url of [
        media.url,
        media.analysis?.audioUrl,
        ...(media.variants || []).map((variant) => variant.url),
      ]) {
        if (url) this.referers.set(url, referer);
      }
    }
    if (media.extension === ".m3u8" || HLS_TYPES.includes(media.mime)) {
      this.hlsUrls.add(media.url);
    }
    return true;
  }

  // The normalized link, when it is one that was found.
  approved(url) {
    const href = parseHttpUrl(url)?.href;
    return href && this.urls.has(href) ? href : "";
  }

  has(url) {
    return this.urls.has(url);
  }

  isHls(url) {
    return this.hlsUrls.has(url);
  }

  refererOf(url) {
    return this.referers.get(url);
  }

  clear() {
    this.hlsUrls.clear();
    this.keys.clear();
    this.referers.clear();
    this.urls.clear();
  }
}

// Turns what a page resolved to into the media the app shows.
function mediaFromResolved(resolved, source, detectedAt = new Date()) {
  const analysis = resolved.analysis
    ? {
        ...resolved.analysis,
        audioUrl:
          resolved.analysis.audioUrl || resolved.analysis.audioSourceUrl || "",
      }
    : null;
  if (analysis) delete analysis.audioSourceUrl;
  return resolved.candidates.flatMap((url) => {
    const parsed = parseHttpUrl(url);
    if (!parsed) return [];
    const classification = classifyMedia(
      parsed.href,
      resolved.candidateTypes?.[parsed.href] || "",
    );
    if (GENERIC_PROVIDERS.has(resolved.provider) && !classification.allowed) {
      return [];
    }
    return {
      allowed: true,
      analysis: analysis && { ...analysis },
      detectedAt: detectedAt.toISOString(),
      extension:
        classification.extension || path.extname(parsed.pathname) || ".mp4",
      hostname: parsed.hostname,
      mime: displayMime(parsed.href, classification),
      pageHost: new URL(resolved.pageUrl).hostname,
      pageUrl: resolved.pageUrl,
      size: resolved.candidateSizes?.[parsed.href] || 0,
      source,
      subtitles: resolved.subtitles || [],
      thumbnail: resolved.thumbnail || "",
      title: resolved.title || "",
      variants: resolved.variants || [],
      url: parsed.href,
    };
  });
}

module.exports = { DetectedMedia, detectionKey, mediaFromResolved };

"use strict";

const { pageFailureReason } = require("./failure-reason");
const { classifyMedia, parseHttpUrl } = require("./policy");
const { genericProviderFor } = require("./provider-registry");
const { resolveBilibiliPage } = require("./providers/bilibili");
const { resolveDirectMedia } = require("./providers/direct-media");
const { DOUYIN_PATH, resolveDouyinPage } = require("./providers/douyin");
const { resolveExtractorPage } = require("./providers/extractor");
const { resolveInternetArchive } = require("./providers/internet-archive");
const { resolveNnyyPage } = require("./providers/nnyy");
const { resolveReanimePage } = require("./providers/reanime");
const { ytDlpJson } = require("./yt-dlp");

const INSTAGRAM_HOSTS = new Set(["instagram.com", "www.instagram.com"]);
const INSTAGRAM_PATH = /^\/(?:p|reel|reels|tv)\/[A-Za-z0-9_-]+\/?$/;
const BILIBILI_HOSTS = new Set(["bilibili.com", "www.bilibili.com"]);
const BILIBILI_PATH = /^\/video\/(BV[A-Za-z0-9]+)\/?$/i;
const DOUYIN_HOSTS = new Set(["douyin.com", "www.douyin.com"]);
const DOUYIN_SHORT_HOSTS = new Set(["v.douyin.com"]);
const DOUYIN_SHORT_PATH = /^\/[A-Za-z0-9_-]+\/?$/;
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
]);
const YOUTUBE_SHORT_HOSTS = new Set(["youtu.be"]);
const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function decodeJsonUrl(value) {
  try {
    return JSON.parse(`"${value}"`);
  } catch {
    return value.replace(/\\u0026/g, "&").replace(/\\\//g, "/");
  }
}

function withHttpsScheme(rawUrl) {
  const value = String(rawUrl || "").trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(value) || !value
    ? value
    : `https://${value}`;
}

function normalizePublicPage(rawUrl, options = {}) {
  rawUrl = withHttpsScheme(rawUrl);
  const parsed = parseHttpUrl(rawUrl);
  if (!parsed) return null;
  const host = parsed.hostname.toLowerCase();
  const instagram =
    INSTAGRAM_HOSTS.has(host) && INSTAGRAM_PATH.test(parsed.pathname);
  const bilibili =
    BILIBILI_HOSTS.has(host) && BILIBILI_PATH.test(parsed.pathname);
  const douyin = DOUYIN_HOSTS.has(host) && DOUYIN_PATH.test(parsed.pathname);
  const douyinShort =
    DOUYIN_SHORT_HOSTS.has(host) && DOUYIN_SHORT_PATH.test(parsed.pathname);
  const youtubeId =
    (YOUTUBE_HOSTS.has(host) && parsed.pathname === "/watch"
      ? parsed.searchParams.get("v")
      : YOUTUBE_HOSTS.has(host) &&
          /^\/shorts\/([^/]+)\/?$/.test(parsed.pathname)
        ? parsed.pathname.match(/^\/shorts\/([^/]+)\/?$/)?.[1]
        : YOUTUBE_SHORT_HOSTS.has(host)
          ? parsed.pathname.split("/").filter(Boolean)[0]
          : "") || "";
  const youtube = YOUTUBE_VIDEO_ID.test(youtubeId);
  if (!instagram && !bilibili && !douyin && !douyinShort && !youtube) {
    return genericProviderFor(rawUrl, options.authorizedDomains)?.url || null;
  }
  if (youtube) {
    return `https://www.youtube.com/watch?v=${youtubeId}`;
  }
  parsed.search = "";
  parsed.hash = "";
  if (instagram) parsed.hostname = "www.instagram.com";
  if (bilibili) parsed.hostname = "www.bilibili.com";
  if (douyin) parsed.hostname = "www.douyin.com";
  if (douyinShort) parsed.hostname = "v.douyin.com";
  return parsed.href;
}

function extractCandidates(html, baseUrl = "") {
  const found = new Set();
  const metaPatterns = [
    /<meta[^>]+property=["']og:video(?::secure_url)?["'][^>]+content=["']([^"']+)["']/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:video(?::secure_url)?["']/gi,
    /<meta[^>]+property=["']og:audio(?::secure_url)?["'][^>]+content=["']([^"']+)["']/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:audio(?::secure_url)?["']/gi,
  ];
  for (const pattern of metaPatterns) {
    for (const match of html.matchAll(pattern)) found.add(decodeHtml(match[1]));
  }
  for (const match of html.matchAll(
    /"(?:video_url|contentUrl)"\s*:\s*"((?:\\.|[^"\\])+)"/g,
  )) {
    found.add(decodeJsonUrl(match[1]));
  }
  for (const match of html.matchAll(
    /<(?:video|audio|source)[^>]+src=["']([^"']+)["']/gi,
  )) {
    found.add(decodeHtml(match[1]));
  }
  return [...found]
    .map((candidate) => {
      try {
        return new URL(candidate, baseUrl || undefined).href;
      } catch {
        return "";
      }
    })
    .filter((candidate) => classifyMedia(candidate).allowed);
}

function extractPageMetadata(html) {
  const readMeta = (property) => {
    const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [
      new RegExp(
        `<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
        "i",
      ),
      new RegExp(
        `<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escaped}["']`,
        "i",
      ),
    ];
    for (const pattern of patterns) {
      const match = html.match(pattern);
      if (match) return decodeHtml(match[1]);
    }
    return "";
  };
  return { thumbnail: readMeta("og:image"), title: readMeta("og:title") };
}

async function resolvePublicPage(rawUrl, options = {}) {
  rawUrl = withHttpsScheme(rawUrl);
  const genericProvider = genericProviderFor(rawUrl, options.authorizedDomains);
  const pageUrl = normalizePublicPage(rawUrl, options);
  if (!pageUrl) {
    return {
      ok: false,
      reason:
        "Media Scout does not support this site. Settings › Supported sites lists the ones it does.",
    };
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (genericProvider?.id === "direct-media") {
    return resolveDirectMedia(pageUrl, fetchImpl);
  }
  if (genericProvider?.id === "nnyy") {
    return resolveNnyyPage(pageUrl, fetchImpl);
  }
  if (genericProvider?.id === "reanime") {
    return resolveReanimePage(pageUrl, fetchImpl);
  }
  const pageHost = new URL(pageUrl).hostname;
  if (
    genericProvider?.id === "public-content" &&
    /(?:^|\.)archive\.org$/i.test(pageHost)
  ) {
    const identifier = new URL(pageUrl).pathname.match(
      /^\/(?:details|download)\/([^/]+)/,
    )?.[1];
    if (identifier) {
      return resolveInternetArchive(pageUrl, identifier, fetchImpl);
    }
  }
  if (pageHost.endsWith("youtube.com")) {
    return resolveExtractorPage(pageUrl, options);
  }
  const bilibiliMatch = new URL(pageUrl).pathname.match(BILIBILI_PATH);
  if (bilibiliMatch) {
    // Bilibili's own API needs no yt-dlp, but offers lower qualities.
    const resolved = await resolveExtractorPage(pageUrl, options);
    if (resolved.ok) return resolved;
    return resolveBilibiliPage(pageUrl, bilibiliMatch[1], fetchImpl);
  }
  if (/(?:^|\.)douyin\.com$/i.test(pageHost)) {
    return resolveDouyinPage(pageUrl, fetchImpl, options.maxHeight);
  }
  const response = await fetchImpl(pageUrl, {
    headers: {
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "en-US,en;q=0.9",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    return {
      ok: false,
      reason: `The public page returned HTTP ${response.status}.`,
    };
  }

  const html = await response.text();
  if (/loginForm|login_required|This Account is Private/i.test(html)) {
    return { ok: false, reason: "This post requires login or is not public." };
  }
  const metadata = extractPageMetadata(html);
  let extractorError = "";
  let candidates = extractCandidates(html, pageUrl);
  if (!candidates.length && !genericProvider && options.extractor !== false) {
    try {
      const info = await (options.extractor || ytDlpJson)(
        pageUrl,
        {
          dumpSingleJson: true,
          format: pageHost.endsWith("instagram.com")
            ? "best[vcodec!=none][acodec!=none]/best"
            : undefined,
          noPlaylist: true,
          noWarnings: true,
          skipDownload: true,
        },
        { timeout: 30_000 },
      );
      const entries = Array.isArray(info?.entries) ? info.entries : [info];
      const primary = entries[0] || {};
      metadata.thumbnail =
        primary.thumbnail ||
        [...(primary.thumbnails || [])].reverse().find((item) => item?.url)
          ?.url ||
        metadata.thumbnail;
      metadata.title = primary.title || primary.description || metadata.title;
      candidates = entries
        .flatMap((entry) => [
          ...(entry?.requested_downloads || []).map((item) => item?.url),
          entry?.url,
        ])
        .filter(Boolean)
        .filter((candidate) => {
          const parsed = parseHttpUrl(candidate);
          return Boolean(parsed);
        });
      candidates = [...new Set(candidates)];
    } catch (error) {
      // Happens when a post is private, removed, or rate-limited.
      extractorError = error.message;
    }
  }
  if (!candidates.length) {
    return {
      ok: false,
      reason: pageFailureReason(
        extractorError,
        "The public page did not expose a complete playable MP4.",
      ),
    };
  }
  return {
    candidates,
    ok: true,
    pageUrl,
    provider: genericProvider?.id || "built-in",
    ...metadata,
  };
}

module.exports = {
  extractCandidates,
  extractPageMetadata,
  normalizePublicPage,
  resolvePublicPage,
};

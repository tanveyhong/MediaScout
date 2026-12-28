"use strict";

const crypto = require("node:crypto");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { needsBoundedRanges } = require("../media-headers");
const { decodePlaylist, decodeSegment } = require("../providers/reanime");
const { limitRate } = require("../rate-limit");
const { json } = require("./respond");
const { subtitleToVtt } = require("./subtitles");

const PROXY_TTL_MS = 30 * 60 * 1000;
const MAX_MEDIA_PROXIES = 5_000;
const RANGE_CHUNK_BYTES = 4 * 1024 * 1024;
const RANGE_CHUNK_ATTEMPTS = 3;
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const FLIXCLOUD = "https://flixcloud.cc";
const FLIXCLOUD_HEADERS = {
  Origin: FLIXCLOUD,
  Referer: `${FLIXCLOUD}/`,
  "User-Agent": BROWSER_USER_AGENT,
};
const FORWARDED_HEADERS = [
  "accept-ranges",
  "content-length",
  "content-range",
  "content-type",
  "etag",
  "last-modified",
];

async function fetchRange(url, headers, start, end, signal) {
  let failure;
  for (let attempt = 0; attempt < RANGE_CHUNK_ATTEMPTS; attempt += 1) {
    try {
      const upstream = await fetch(url, {
        headers: { ...headers, Range: `bytes=${start}-${end}` },
        signal,
      });
      const range = upstream.headers
        .get("content-range")
        ?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
      if (upstream.status !== 206 || Number(range?.[1]) !== start) {
        await upstream.body?.cancel();
        return { status: upstream.status === 206 ? 502 : upstream.status };
      }
      const body = Buffer.from(await upstream.arrayBuffer());
      if (body.length !== Number(range[2]) - start + 1) {
        throw new Error("Upstream returned a short range.");
      }
      return {
        body,
        contentType: upstream.headers.get("content-type") || "",
        status: 206,
        total: Number(range[3]),
      };
    } catch (error) {
      if (signal.aborted) throw error;
      failure = error;
    }
  }
  throw failure;
}

// Serves the client one continuous response while only ever asking upstream
// for bounded ranges.
async function proxyInBoundedRanges(
  { limiter, url },
  headers,
  request,
  response,
  signal,
) {
  const asked = String(request.headers.range || "").match(
    /^bytes=(\d+)-(\d*)$/i,
  );
  const start = asked ? Number(asked[1]) : 0;
  const askedEnd = asked?.[2] ? Number(asked[2]) : Infinity;
  const head = request.method === "HEAD";
  const firstEnd = head
    ? start
    : Math.min(askedEnd, start + RANGE_CHUNK_BYTES - 1);
  const first = await fetchRange(url, headers, start, firstEnd, signal);
  if (first.status !== 206) {
    json(response, first.status >= 400 ? first.status : 502, {
      ok: false,
      message: "Unable to stream resolved media.",
    });
    return;
  }
  const last = Math.min(askedEnd, first.total - 1);
  response.writeHead(asked ? 206 : 200, {
    "accept-ranges": "bytes",
    "content-length": last - start + 1,
    ...(asked
      ? { "content-range": `bytes ${start}-${last}/${first.total}` }
      : {}),
    ...(first.contentType ? { "content-type": first.contentType } : {}),
  });
  if (head) {
    response.end();
    return;
  }
  async function* chunks() {
    yield first.body;
    for (let offset = start + first.body.length; offset <= last;) {
      const chunk = await fetchRange(
        url,
        headers,
        offset,
        Math.min(last, offset + RANGE_CHUNK_BYTES - 1),
        signal,
      );
      if (chunk.status !== 206) {
        throw new Error(`Media range returned HTTP ${chunk.status}.`);
      }
      yield chunk.body;
      offset += chunk.body.length;
    }
  }
  const media = limiter ? limitRate(chunks(), limiter) : chunks();
  await pipeline(Readable.from(media, { objectMode: false }), response);
}

// Fails the response politely if nothing was sent yet, or cuts it off.
function failStream(response, message) {
  if (!response.headersSent) json(response, 502, { ok: false, message });
  else response.destroy();
}

// Local links (http://127.0.0.1/...) that stand for remote media, playlists
// and subtitles. Sites check the Referer, decode their own segments, or need
// subtitles converted, so the player and downloader read through these.
class MediaProxies {
  // `baseUrl` gives the bridge's own address, known once it listens.
  constructor({ baseUrl, log, ttlMs = PROXY_TTL_MS }) {
    this.baseUrl = baseUrl;
    this.log = log;
    this.ttlMs = ttlMs;
    this.entries = new Map();
  }

  add(entry) {
    const token = crypto.randomUUID();
    this.entries.set(token, { createdAt: Date.now(), ...entry });
    return token;
  }

  mediaUrl(entry, filename = "video.mp4") {
    return `${this.baseUrl()}/media/${this.add(entry)}/${encodeURIComponent(filename)}`;
  }

  manifestUrl(entry) {
    return `${this.baseUrl()}/manifest/${this.add(entry)}/index.m3u8`;
  }

  subtitleUrl(entry) {
    return `${this.baseUrl()}/subtitle/${this.add(entry)}/subtitle.vtt`;
  }

  resourceUrl(entry, filename) {
    return `${this.baseUrl()}/resource/${this.add(entry)}/${encodeURIComponent(filename)}`;
  }

  prune() {
    const cutoff = Date.now() - this.ttlMs;
    for (const [token, entry] of this.entries) {
      if (entry.createdAt < cutoff) this.entries.delete(token);
    }
    while (this.entries.size > MAX_MEDIA_PROXIES) {
      this.entries.delete(this.entries.keys().next().value);
    }
  }

  // For the app's own downloads, which can outlast the usual expiry.
  proxyMedia(url, pageUrl, filename = "video.mp4", limiter = null) {
    let target = { pageUrl, url };
    if (url.startsWith(`${this.baseUrl()}/`)) {
      // Already a local link, so read from what it stands for.
      target = this.entries.get(url.match(/\/media\/([a-f0-9-]+)\//i)?.[1]);
      if (!target) return url;
    }
    return this.mediaUrl({ ...target, createdAt: Infinity, limiter }, filename);
  }

  // Serves a request for one of the links; false when it is for none.
  handle(request, response) {
    if (request.method !== "GET" && request.method !== "HEAD") return false;
    const url = request.url || "";
    const subtitle = url.match(/^\/subtitle\/([a-f0-9-]+)\/subtitle\.vtt$/i);
    if (subtitle) {
      this.serveSubtitle(subtitle[1], request, response);
      return true;
    }
    const manifest = url.match(/^\/manifest\/([a-f0-9-]+)\/index\.m3u8$/i);
    if (manifest) {
      this.serveManifest(manifest[1], request, response);
      return true;
    }
    const media = url.match(/^\/(?:media|resource)\/([a-f0-9-]+)\/[^/?]+$/i);
    if (media) {
      this.serveMedia(media[1], request, response);
      return true;
    }
    return false;
  }

  serveSubtitle(token, request, response) {
    const subtitle = this.entries.get(token);
    if (!subtitle?.subtitleUrl) {
      json(response, 404, { ok: false, message: "Subtitle expired." });
      return;
    }
    fetch(subtitle.subtitleUrl, {
      headers: FLIXCLOUD_HEADERS,
      method: request.method,
    })
      .then(async (upstream) => {
        if (!upstream.ok) {
          throw new Error(`Subtitle returned HTTP ${upstream.status}.`);
        }
        const vtt =
          request.method === "HEAD"
            ? ""
            : subtitleToVtt(await upstream.text(), subtitle.format);
        response.writeHead(200, {
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
          "Content-Type": "text/vtt; charset=utf-8",
        });
        response.end(vtt);
      })
      .catch(() => {
        if (!response.headersSent) {
          json(response, 502, {
            ok: false,
            message: "Unable to fetch the subtitle.",
          });
        }
      });
  }

  serveManifest(token, request, response) {
    const manifest = this.entries.get(token);
    if (!manifest?.manifestText && !manifest?.manifestUrl) {
      json(response, 404, { ok: false, message: "Manifest expired." });
      return;
    }
    const sendManifest = (manifestText) => {
      response.writeHead(200, {
        "Cache-Control": "no-store",
        "Content-Type": "application/vnd.apple.mpegurl",
      });
      response.end(request.method === "HEAD" ? "" : manifestText);
    };
    if (manifest.manifestText) {
      sendManifest(manifest.manifestText);
      return;
    }
    fetch(manifest.manifestUrl, {
      headers: FLIXCLOUD_HEADERS,
      method: request.method,
    })
      .then(async (upstream) => {
        if (!upstream.ok) {
          throw new Error(`Playlist returned HTTP ${upstream.status}.`);
        }
        if (request.method === "HEAD") {
          sendManifest("");
          return;
        }
        const decoded = decodePlaylist(
          await upstream.text(),
          manifest.playlistKey,
        );
        sendManifest(this.localizePlaylist(decoded, manifest));
      })
      .catch((error) => {
        this.log?.("error", "flixcloud-manifest-proxy-failed", {
          message: error?.message || String(error),
        });
        if (!response.headersSent) {
          json(response, 502, {
            ok: false,
            message: "Unable to decode the FlixCloud playlist.",
          });
        }
      });
  }

  // Points every link of a decoded playlist here: nested playlists to decode
  // in turn, and segments to decode as they are read.
  localizePlaylist(playlist, { manifestUrl, playlistKey }) {
    const localize = (value) => {
      const absolute = new URL(value, manifestUrl).href;
      if (/\.m3u8(?:$|[?#])/i.test(absolute)) {
        return this.manifestUrl({ manifestUrl: absolute, playlistKey });
      }
      return this.resourceUrl(
        { decodeSegment: true, pageUrl: `${FLIXCLOUD}/`, url: absolute },
        new URL(absolute).pathname.split("/").pop() || "resource.bin",
      );
    };
    return playlist
      .replace(/URI="([^"]+)"/g, (_match, value) => `URI="${localize(value)}"`)
      .split(/\r?\n/)
      .map((line) => (line && !line.startsWith("#") ? localize(line) : line))
      .join("\n");
  }

  serveMedia(token, request, response) {
    const proxy = this.entries.get(token);
    if (!proxy || proxy.createdAt < Date.now() - this.ttlMs) {
      if (proxy) this.entries.delete(token);
      json(response, 404, { ok: false, message: "Media link expired." });
      return;
    }
    const headers = {
      ...(proxy.pageUrl ? { Referer: proxy.pageUrl } : {}),
      "User-Agent": BROWSER_USER_AGENT,
    };
    if (proxy.pageUrl === `${FLIXCLOUD}/`) headers.Origin = FLIXCLOUD;
    if (request.headers.range) headers.Range = request.headers.range;
    const controller = new AbortController();
    request.once("aborted", () => controller.abort());
    response.once("close", () => {
      if (!response.writableEnded) controller.abort();
    });
    const failed = () =>
      failStream(response, "Unable to stream resolved media.");
    if (needsBoundedRanges(proxy.pageUrl)) {
      proxyInBoundedRanges(
        proxy,
        headers,
        request,
        response,
        controller.signal,
      ).catch(failed);
      return;
    }
    fetch(proxy.url, {
      headers,
      method: request.method,
      signal: controller.signal,
    })
      .then(async (upstream) => {
        if (proxy.decodeSegment && request.method !== "HEAD") {
          if (!upstream.ok) {
            throw new Error(`Segment returned HTTP ${upstream.status}.`);
          }
          const decoded = decodeSegment(await upstream.arrayBuffer());
          response.writeHead(upstream.status, {
            "Cache-Control": "no-store",
            "Content-Length": decoded.length,
            "Content-Type": "application/octet-stream",
          });
          response.end(decoded);
          return;
        }
        const forwarded = {};
        for (const name of FORWARDED_HEADERS) {
          const value = upstream.headers.get(name);
          if (value) forwarded[name] = value;
        }
        response.writeHead(upstream.status, forwarded);
        if (request.method === "HEAD" || !upstream.body) {
          response.end();
          return;
        }
        const body = Readable.fromWeb(upstream.body);
        const stream = proxy.limiter
          ? Readable.from(limitRate(body, proxy.limiter), { objectMode: false })
          : body;
        stream.on("error", (error) => {
          if (error?.name !== "AbortError" && !response.destroyed) {
            response.destroy(error);
          }
        });
        response.on("error", () => stream.destroy());
        stream.pipe(response);
      })
      .catch(failed);
  }
}

module.exports = { MediaProxies };

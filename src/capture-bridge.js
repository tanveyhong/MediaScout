"use strict";

const http = require("node:http");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { unpackedBinaryPath } = require("./binary-path");
const ffmpegPath = unpackedBinaryPath(require("ffmpeg-static"));
const { needsBoundedRanges } = require("./media-headers");
const { classifyMedia, parseHttpUrl } = require("./policy");
const { NOTHING_READ, READ_ONE_FRAME } = require("./media-check");
const { resolvePublicPage } = require("./page-resolver");
const { normalizeDomainList } = require("./provider-registry");
const { limitRate } = require("./rate-limit");
const { decodePlaylist, decodeSegment } = require("./reanime-resolver");

const DEFAULT_BRIDGE_PORT = 48_731;
const ALLOWED_EXTENSION_ORIGINS =
  /^(chrome-extension|moz-extension):\/\/[a-z0-9-]+$/i;
const PROXY_TTL_MS = 30 * 60 * 1000;
const MAX_MEDIA_PROXIES = 5_000;
const MAX_CAPTURE_PAYLOAD = 1024 * 1024;
const PAIR_REQUEST_TTL_MS = 60 * 1000;
const MAX_WRONG_CODES = 20;
const RANGE_CHUNK_BYTES = 4 * 1024 * 1024;
const RANGE_CHUNK_ATTEMPTS = 3;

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

function isAllowedOrigin(origin) {
  return ALLOWED_EXTENSION_ORIGINS.test(String(origin || ""));
}

const IMAGE_CODECS = /^(?:mjpeg|png|webp|gif|bmp|tiff)$/i;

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

function json(response, status, body, origin = "") {
  const headers = {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
  };
  if (isAllowedOrigin(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers.Vary = "Origin";
  }
  response.writeHead(status, headers);
  response.end(JSON.stringify(body));
}

function subtitleTimestamp(value) {
  const match = String(value)
    .trim()
    .match(/^(\d+):(\d{2}):(\d{2})[.,](\d+)$/);
  if (!match) return value;
  return `${match[1].padStart(2, "0")}:${match[2]}:${match[3]}.${match[4].padEnd(3, "0").slice(0, 3)}`;
}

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

function startCaptureBridge(
  onCapture,
  port = DEFAULT_BRIDGE_PORT,
  getResolverOptions = () => ({}),
  bridgeOptions = {},
) {
  const commands = [];
  // When each paired extension last checked in, and its version.
  const extensions = new Map();
  const mediaProxies = new Map();
  const sockets = new Set();
  const proxyTtlMs = bridgeOptions.proxyTtlMs || PROXY_TTL_MS;
  const probeMediaImpl = bridgeOptions.probeMedia || probeMedia;
  const resolvePublicPageImpl =
    bridgeOptions.resolvePublicPage || resolvePublicPage;
  const pairingCode = String(bridgeOptions.pairingCode || "");
  // Keys issued to extensions the user clicked Allow for. The caller owns the
  // list, so it survives a bridge restart and can be revoked.
  const tokens = bridgeOptions.tokens || new Set();
  const approvePairing = bridgeOptions.approvePairing;
  const pairRequestTtlMs =
    bridgeOptions.pairRequestTtlMs || PAIR_REQUEST_TTL_MS;
  let pairRequest = null;
  let pairedOrigin = "";
  let pairedByCode = false;
  let wrongCodes = 0;
  const startPairRequest = () => {
    const controller = new AbortController();
    const entry = {
      id: crypto.randomUUID(),
      number: String(crypto.randomInt(10, 100)),
      status: "pending",
      token: "",
    };
    const settle = (approved) => {
      if (entry.status !== "pending") return;
      clearTimeout(timer);
      entry.status = approved ? "approved" : "denied";
      if (!approved) return;
      entry.token = crypto.randomBytes(32).toString("hex");
      tokens.add(entry.token);
      bridgeOptions.onTokensChanged?.();
    };
    const timer = setTimeout(() => {
      entry.status = "expired";
      controller.abort();
    }, pairRequestTtlMs);
    timer.unref?.();
    pairRequest = entry;
    Promise.resolve(
      approvePairing({ number: entry.number, signal: controller.signal }),
    ).then(
      (approved) => settle(approved === true),
      () => settle(false),
    );
    return entry;
  };
  const extensionAuthorized = (origin, request) => {
    if (origin && !isAllowedOrigin(origin)) return false;
    const key = String(request?.headers["x-media-scout-pairing"] || "");
    if (tokens.has(key)) {
      pairedByCode = true;
      return true;
    }
    // The six-digit code is only kept for extensions paired before approval
    // keys existed, and stops working if something keeps guessing at it.
    const codeUsable = Boolean(pairingCode) && wrongCodes < MAX_WRONG_CODES;
    const codeMatches = codeUsable && key === pairingCode;
    if (/^\d{6}$/.test(key) && key !== pairingCode) wrongCodes += 1;
    // Chrome omits Origin on an extension's GET requests to a host it has
    // permission for, so the saved code alone reconnects it after a restart.
    // Web pages cannot send the custom header without a preflight carrying
    // their Origin, which OPTIONS rejects.
    if (!origin && codeMatches) {
      pairedByCode = true;
      return true;
    }
    if (!isAllowedOrigin(origin)) return false;
    if (!pairedOrigin && !pairingCode) pairedOrigin = origin;
    if (!pairedOrigin && codeMatches) pairedOrigin = origin;
    return origin === pairedOrigin && (!key || codeMatches || !pairingCode);
  };
  const pruneMediaProxies = () => {
    const cutoff = Date.now() - proxyTtlMs;
    for (const [token, proxy] of mediaProxies) {
      if (proxy.createdAt < cutoff) mediaProxies.delete(token);
    }
    while (mediaProxies.size > MAX_MEDIA_PROXIES) {
      mediaProxies.delete(mediaProxies.keys().next().value);
    }
  };
  const server = http.createServer((request, response) => {
    const origin = request.headers.origin || "";
    pruneMediaProxies();
    const proxyMatch = request.url?.match(
      /^\/(?:media|resource)\/([a-f0-9-]+)\/[^/?]+$/i,
    );
    const manifestMatch = request.url?.match(
      /^\/manifest\/([a-f0-9-]+)\/index\.m3u8$/i,
    );
    const subtitleMatch = request.url?.match(
      /^\/subtitle\/([a-f0-9-]+)\/subtitle\.vtt$/i,
    );

    if (
      (request.method === "GET" || request.method === "HEAD") &&
      subtitleMatch
    ) {
      const subtitle = mediaProxies.get(subtitleMatch[1]);
      if (!subtitle?.subtitleUrl) {
        json(response, 404, { ok: false, message: "Subtitle expired." });
        return;
      }
      fetch(subtitle.subtitleUrl, {
        headers: {
          Origin: "https://flixcloud.cc",
          Referer: "https://flixcloud.cc/",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
            "AppleWebKit/537.36 Chrome/136.0.0.0 Safari/537.36",
        },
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
      return;
    }

    if (
      (request.method === "GET" || request.method === "HEAD") &&
      manifestMatch
    ) {
      const manifest = mediaProxies.get(manifestMatch[1]);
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
        headers: {
          Origin: "https://flixcloud.cc",
          Referer: "https://flixcloud.cc/",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
            "AppleWebKit/537.36 (KHTML, like Gecko) " +
            "Chrome/136.0.0.0 Safari/537.36",
        },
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
          const localizePlaylist = (value) => {
            const absolute = new URL(value, manifest.manifestUrl).href;
            const token = crypto.randomUUID();
            if (/\.m3u8(?:$|[?#])/i.test(absolute)) {
              mediaProxies.set(token, {
                createdAt: Date.now(),
                manifestUrl: absolute,
                playlistKey: manifest.playlistKey,
              });
              return (
                `http://127.0.0.1:${server.address().port}` +
                `/manifest/${token}/index.m3u8`
              );
            }
            mediaProxies.set(token, {
              createdAt: Date.now(),
              decodeSegment: true,
              pageUrl: "https://flixcloud.cc/",
              url: absolute,
            });
            const filename =
              new URL(absolute).pathname.split("/").pop() || "resource.bin";
            return (
              `http://127.0.0.1:${server.address().port}` +
              `/resource/${token}/${encodeURIComponent(filename)}`
            );
          };
          const rewritten = decoded
            .replace(
              /URI="([^"]+)"/g,
              (_match, value) => `URI="${localizePlaylist(value)}"`,
            )
            .split(/\r?\n/)
            .map((line) =>
              line && !line.startsWith("#") ? localizePlaylist(line) : line,
            )
            .join("\n");
          sendManifest(rewritten);
        })
        .catch((error) => {
          bridgeOptions.log?.("error", "flixcloud-manifest-proxy-failed", {
            message: error?.message || String(error),
          });
          if (!response.headersSent) {
            json(response, 502, {
              ok: false,
              message: "Unable to decode the FlixCloud playlist.",
            });
          }
        });
      return;
    }

    if ((request.method === "GET" || request.method === "HEAD") && proxyMatch) {
      const proxy = mediaProxies.get(proxyMatch[1]);
      if (!proxy || proxy.createdAt < Date.now() - proxyTtlMs) {
        if (proxy) mediaProxies.delete(proxyMatch[1]);
        json(response, 404, { ok: false, message: "Media link expired." });
        return;
      }
      const headers = {
        ...(proxy.pageUrl ? { Referer: proxy.pageUrl } : {}),
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
          "(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
      };
      if (proxy.pageUrl === "https://flixcloud.cc/") {
        headers.Origin = "https://flixcloud.cc";
      }
      if (request.headers.range) headers.Range = request.headers.range;
      const controller = new AbortController();
      request.once("aborted", () => controller.abort());
      response.once("close", () => {
        if (!response.writableEnded) controller.abort();
      });
      if (needsBoundedRanges(proxy.pageUrl)) {
        proxyInBoundedRanges(
          proxy,
          headers,
          request,
          response,
          controller.signal,
        ).catch(() => {
          if (!response.headersSent) {
            json(response, 502, {
              ok: false,
              message: "Unable to stream resolved media.",
            });
          } else {
            response.destroy();
          }
        });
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
          for (const name of [
            "accept-ranges",
            "content-length",
            "content-range",
            "content-type",
            "etag",
            "last-modified",
          ]) {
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
            ? Readable.from(limitRate(body, proxy.limiter), {
                objectMode: false,
              })
            : body;
          stream.on("error", (error) => {
            if (error?.name !== "AbortError" && !response.destroyed) {
              response.destroy(error);
            }
          });
          response.on("error", () => stream.destroy());
          stream.pipe(response);
        })
        .catch(() => {
          if (!response.headersSent) {
            json(response, 502, {
              ok: false,
              message: "Unable to stream resolved media.",
            });
          } else {
            response.destroy();
          }
        });
      return;
    }

    if (request.method === "OPTIONS") {
      if (!isAllowedOrigin(origin)) {
        json(response, 403, {
          ok: false,
          message: "Extension origin required.",
        });
        return;
      }
      response.writeHead(204, {
        "Access-Control-Allow-Headers":
          "content-type,x-media-scout-pairing,x-media-scout-version",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Max-Age": "600",
        Vary: "Origin",
      });
      response.end();
      return;
    }

    if (request.method === "GET" && request.url === "/status") {
      json(
        response,
        200,
        {
          ok: true,
          paired: extensionAuthorized(origin, request),
          pairingRequired: Boolean(pairingCode),
          service: "Media Scout capture bridge",
          appChannel: bridgeOptions.appChannel || "installed",
          appVersion: bridgeOptions.appVersion || "",
        },
        origin,
      );
      return;
    }

    if (request.method === "POST" && request.url === "/pair") {
      if (!extensionAuthorized(origin, request)) {
        json(
          response,
          403,
          { ok: false, message: "Pairing code is incorrect." },
          origin,
        );
        return;
      }
      json(response, 200, { ok: true, paired: true }, origin);
      return;
    }

    if (request.method === "POST" && request.url === "/pair-request") {
      if (!isAllowedOrigin(origin) || !approvePairing) {
        json(response, 403, {
          ok: false,
          message: "Extension origin required.",
        });
        return;
      }
      if (pairRequest?.status === "pending") {
        json(
          response,
          429,
          { ok: false, message: "Answer the request already open in the app." },
          origin,
        );
        return;
      }
      const { id, number } = startPairRequest();
      json(response, 202, { ok: true, number, requestId: id }, origin);
      return;
    }

    const pairStatus =
      request.method === "GET" &&
      request.url?.match(/^\/pair-request\/([a-f0-9-]+)$/i);
    if (pairStatus) {
      // The unguessable request id is the credential here; Chrome sends no
      // Origin on an extension GET.
      if (
        (origin && !isAllowedOrigin(origin)) ||
        pairRequest?.id !== pairStatus[1]
      ) {
        json(response, 404, { ok: false, status: "expired" }, origin);
        return;
      }
      const { status, token } = pairRequest;
      if (status !== "pending") pairRequest = null;
      json(response, 200, { ok: true, status, token }, origin);
      return;
    }

    if (request.method === "GET" && request.url === "/commands") {
      if (!extensionAuthorized(origin, request)) {
        json(response, 403, {
          ok: false,
          message: "Extension origin required.",
        });
        return;
      }
      extensions.set(request.headers["x-media-scout-pairing"] || origin, {
        seenAt: Date.now(),
        version: String(request.headers["x-media-scout-version"] || ""),
      });
      json(
        response,
        200,
        {
          // Lets the extension report pages here that have no media playing.
          authorizedDomains: normalizeDomainList(
            bridgeOptions.getAuthorizedDomains?.(),
          ),
          commands: commands.splice(0, commands.length),
          ok: true,
        },
        origin,
      );
      return;
    }

    if (request.method !== "POST" || request.url !== "/resolve") {
      json(response, 404, { ok: false, message: "Not found." }, origin);
      return;
    }

    if (!extensionAuthorized(origin, request)) {
      json(response, 403, { ok: false, message: "Extension origin required." });
      return;
    }

    let raw = "";
    let tooLarge = false;
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      if (tooLarge) return;
      raw += chunk;
      if (raw.length > MAX_CAPTURE_PAYLOAD) {
        raw = "";
        tooLarge = true;
      }
    });
    request.on("end", async () => {
      try {
        if (tooLarge) {
          json(
            response,
            413,
            { ok: false, message: "Capture payload is too large." },
            origin,
          );
          return;
        }
        const payload = JSON.parse(raw);
        bridgeOptions.log?.("info", "bridge-resolve-received", {
          hasManifest: /^\s*#EXTM3U/i.test(String(payload.manifestText || "")),
          mediaUrl: String(payload.mediaUrl || ""),
          pageUrl: String(payload.pageUrl || ""),
        });
        const page = parseHttpUrl(payload.pageUrl);
        const mediaHint = parseHttpUrl(payload.mediaUrl);
        const usableCapturedHint = Boolean(page && mediaHint);
        const isReanimePage =
          page && /(?:^|\.)reanime\.to$/i.test(page.hostname);
        let selectedCapturedMedia = null;
        if (usableCapturedHint) {
          const candidates = [
            mediaHint.href,
            ...(Array.isArray(payload.mediaCandidates)
              ? payload.mediaCandidates
              : []),
          ]
            .map((url) => parseHttpUrl(url))
            .filter((url) => url && !["blob:", "data:"].includes(url.protocol))
            .map((url) => url.href)
            .filter((url, index, all) => index === all.indexOf(url))
            .slice(0, 16);
          const probes = (
            await Promise.all(
              candidates.map((url) => probeMediaImpl(url, page.href)),
            )
          ).filter(
            (probe) =>
              !probe.empty && !IMAGE_CODECS.test(probe.videoCodec || ""),
          );
          selectedCapturedMedia =
            probes.find(
              (probe) =>
                /^(?:h264|avc)/i.test(probe.videoCodec) && probe.audioCodec,
            ) ||
            probes.find((probe) => probe.videoCodec && probe.audioCodec) ||
            probes.find((probe) => /^(?:h264|avc)/i.test(probe.videoCodec)) ||
            probes.find((probe) => probe.videoCodec) ||
            null;
          if (!selectedCapturedMedia && isReanimePage) {
            const hlsUrl = candidates.find((url) => classifyMedia(url).isHls);
            if (hlsUrl) {
              selectedCapturedMedia = {
                audioCodec: "",
                duration: "",
                url: hlsUrl,
                videoCodec: "",
              };
            }
          }
          const separateAudio =
            selectedCapturedMedia && !selectedCapturedMedia.audioCodec
              ? probes.find((probe) => !probe.videoCodec && probe.audioCodec)
              : null;
          if (selectedCapturedMedia && separateAudio) {
            selectedCapturedMedia.audioSourceUrl = separateAudio.url;
            selectedCapturedMedia.audioCodec = separateAudio.audioCodec;
          }
        }
        // Captured links that probe as nothing playable fall back to the page
        // resolver, except on Re:ANIME where only the captured HLS is usable.
        const useCapturedMedia =
          usableCapturedHint && (selectedCapturedMedia || isReanimePage);
        let resolverOptions;
        let resolved;
        try {
          resolverOptions = useCapturedMedia
            ? {}
            : await getResolverOptions(payload.pageUrl);
          resolved = useCapturedMedia
            ? {
                analysis: selectedCapturedMedia,
                candidateTypes:
                  selectedCapturedMedia &&
                  /\.m3u8(?:$|[?#])/i.test(selectedCapturedMedia.url)
                    ? {
                        [selectedCapturedMedia.url]:
                          "application/vnd.apple.mpegurl",
                      }
                    : {},
                candidates: selectedCapturedMedia
                  ? [selectedCapturedMedia.url]
                  : [],
                ok: Boolean(selectedCapturedMedia),
                pageUrl: page.href,
                thumbnail: String(payload.thumbnail || ""),
                title: String(payload.title || ""),
                reason: selectedCapturedMedia
                  ? ""
                  : "FlixCloud exposed no readable HLS media.",
              }
            : await resolvePublicPageImpl(payload.pageUrl, resolverOptions);
          if (
            resolved.ok &&
            isReanimePage &&
            selectedCapturedMedia &&
            /^\s*#EXTM3U/i.test(String(payload.manifestText || ""))
          ) {
            const sourceUrl = selectedCapturedMedia.url;
            const absoluteManifest = String(payload.manifestText)
              .replace(
                /URI="([^"]+)"/g,
                (_match, value) => `URI="${new URL(value, sourceUrl).href}"`,
              )
              .split(/\r?\n/)
              .map((line) =>
                line && !line.startsWith("#")
                  ? new URL(line, sourceUrl).href
                  : line,
              )
              .join("\n");
            const token = crypto.randomUUID();
            mediaProxies.set(token, {
              createdAt: Date.now(),
              manifestText: absoluteManifest,
            });
            const localManifest =
              `http://127.0.0.1:${server.address().port}` +
              `/manifest/${token}/index.m3u8`;
            resolved.candidates = [localManifest];
            resolved.candidateTypes = {
              [localManifest]: "application/vnd.apple.mpegurl",
            };
          }
        } finally {
          resolverOptions?.dispose?.();
        }
        if (!resolved.ok) {
          json(response, 422, resolved, origin);
          return;
        }
        if (
          resolved.provider === "reanime" &&
          resolved.playlistKey &&
          resolved.candidates[0]
        ) {
          const token = crypto.randomUUID();
          mediaProxies.set(token, {
            createdAt: Date.now(),
            manifestUrl: resolved.candidates[0],
            playlistKey: resolved.playlistKey,
          });
          const localManifest =
            `http://127.0.0.1:${server.address().port}` +
            `/manifest/${token}/index.m3u8`;
          resolved.candidates = [localManifest];
          resolved.candidateTypes = {
            [localManifest]: "application/vnd.apple.mpegurl",
          };
          resolved.subtitles = (resolved.subtitles || []).map((subtitle) => {
            const subtitleToken = crypto.randomUUID();
            mediaProxies.set(subtitleToken, {
              createdAt: Date.now(),
              format: subtitle.format,
              subtitleUrl: subtitle.url,
            });
            return {
              ...subtitle,
              url:
                `http://127.0.0.1:${server.address().port}` +
                `/subtitle/${subtitleToken}/subtitle.vtt`,
            };
          });
        }
        for (const url of resolved.candidates.slice(0, 1)) {
          const parsed = parseHttpUrl(url);
          if (!parsed) continue;
          let deliveredUrl = parsed.href;
          let deliveredVariants = resolved.variants || [];
          const resolvedPageHost = new URL(resolved.pageUrl).hostname;
          if (
            resolvedPageHost.endsWith("bilibili.com") ||
            resolvedPageHost.endsWith("douyin.com") ||
            resolvedPageHost.endsWith("youtube.com") ||
            resolvedPageHost.endsWith("instagram.com") ||
            Boolean(resolved.analysis?.audioSourceUrl)
          ) {
            const sourceVariants = resolved.variants?.length
              ? resolved.variants
              : [{ label: "Best available", size: 0, url: parsed.href }];
            deliveredVariants = sourceVariants.map((variant) => {
              const token = crypto.randomUUID();
              mediaProxies.set(token, {
                createdAt: Date.now(),
                pageUrl: resolved.pageUrl,
                url: variant.url,
              });
              return {
                ...variant,
                url: `http://127.0.0.1:${server.address().port}/media/${token}/video.mp4`,
              };
            });
            const chosen = sourceVariants.findIndex(
              (variant) => variant.url === parsed.href,
            );
            deliveredUrl =
              deliveredVariants[Math.max(chosen, 0)]?.url || deliveredUrl;
            if (resolved.analysis?.audioSourceUrl) {
              const audioToken = crypto.randomUUID();
              mediaProxies.set(audioToken, {
                createdAt: Date.now(),
                pageUrl: resolved.pageUrl,
                url: resolved.analysis.audioSourceUrl,
              });
              resolved.analysis.audioUrl = `http://127.0.0.1:${server.address().port}/media/${audioToken}/audio.m4a`;
              delete resolved.analysis.audioSourceUrl;
            }
          }
          const mediaType =
            resolved.candidateTypes?.[parsed.href] || "video/mp4";
          const isHls =
            mediaType === "application/vnd.apple.mpegurl" ||
            /\.m3u8(?:$|[?#])/i.test(parsed.href);
          onCapture({
            allowed: true,
            analysis: resolved.analysis || null,
            detectedAt: new Date().toISOString(),
            extension: isHls ? ".m3u8" : ".mp4",
            hostname: parsed.hostname,
            mime: isHls ? "application/vnd.apple.mpegurl" : "video/mp4",
            pageHost: new URL(resolved.pageUrl).hostname,
            pageUrl: resolved.pageUrl,
            size: resolved.candidateSizes?.[parsed.href] || 0,
            source: "Public page resolver",
            subtitles: resolved.subtitles || [],
            thumbnail: resolved.thumbnail || "",
            title: resolved.title || "",
            variants: deliveredVariants,
            url: deliveredUrl,
          });
        }
        json(
          response,
          202,
          { count: resolved.candidates.length, ok: true },
          origin,
        );
      } catch {
        json(
          response,
          400,
          { ok: false, message: "Invalid capture payload." },
          origin,
        );
      }
    });
  });

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });

  server.shutdown = () => {
    server.close();
    for (const socket of sockets) socket.destroy();
    sockets.clear();
  };
  // Of the extensions running now; they check in at least every 30 seconds.
  server.extensionVersions = () =>
    [...extensions.values()]
      .filter(({ seenAt }) => Date.now() - seenAt < 60_000)
      .map(({ version }) => version);
  server.isPaired = () => Boolean(pairedOrigin) || pairedByCode;

  // For the app's own downloads, which can outlast the usual expiry.
  server.proxyMedia = (
    url,
    pageUrl,
    filename = "video.mp4",
    limiter = null,
  ) => {
    const origin = `http://127.0.0.1:${server.address().port}`;
    let target = { pageUrl, url };
    if (url.startsWith(`${origin}/`)) {
      // Already a local link, so read from what it stands for.
      target = mediaProxies.get(url.match(/\/media\/([a-f0-9-]+)\//i)?.[1]);
      if (!target) return url;
    }
    const token = crypto.randomUUID();
    mediaProxies.set(token, { ...target, createdAt: Infinity, limiter });
    return `${origin}/media/${token}/${encodeURIComponent(filename)}`;
  };

  server.enqueueCommand = (command) => {
    commands.push(command);
    if (commands.length > 30) commands.splice(0, commands.length - 30);
  };
  server.listen(port, "127.0.0.1");
  return server;
}

module.exports = {
  ALLOWED_EXTENSION_ORIGINS,
  DEFAULT_BRIDGE_PORT,
  isAllowedOrigin,
  probeMedia,
  startCaptureBridge,
};

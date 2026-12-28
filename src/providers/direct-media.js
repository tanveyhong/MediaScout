"use strict";

const path = require("node:path");
const { classifyMedia } = require("../policy");

async function resolveDirectMedia(url, fetchImpl) {
  let contentType = "";
  let size = 0;
  try {
    const response = await fetchImpl(url, {
      method: "HEAD",
      redirect: "follow",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      return {
        ok: false,
        reason: `The direct media server returned HTTP ${response.status}.`,
      };
    }
    contentType = response.headers?.get?.("content-type") || "";
    size = Number(response.headers?.get?.("content-length")) || 0;
  } catch {
    // File extensions remain sufficient when a server does not implement HEAD.
  }
  const media = classifyMedia(url, contentType);
  if (!media.allowed) return { ok: false, reason: media.reason };
  return {
    candidateSizes: { [url]: size },
    candidateTypes: { [url]: contentType },
    candidates: [url],
    ok: true,
    pageUrl: url,
    provider: "direct-media",
    title: decodeURIComponent(path.parse(new URL(url).pathname).name),
  };
}

module.exports = { resolveDirectMedia };

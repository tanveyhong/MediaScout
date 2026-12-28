"use strict";

const { classifyMedia } = require("../policy");

async function resolveInternetArchive(pageUrl, identifier, fetchImpl) {
  const response = await fetchImpl(
    `https://archive.org/metadata/${encodeURIComponent(identifier)}`,
    { signal: AbortSignal.timeout(15_000) },
  );
  if (!response.ok) {
    return {
      ok: false,
      reason: `Internet Archive metadata returned HTTP ${response.status}.`,
    };
  }
  const metadata = await response.json();
  const candidates = [];
  const candidateSizes = {};
  const candidateTypes = {};
  for (const file of metadata?.files || []) {
    if (!file?.name) continue;
    const url = `https://archive.org/download/${encodeURIComponent(identifier)}/${file.name
      .split("/")
      .map(encodeURIComponent)
      .join("/")}`;
    if (!classifyMedia(url, file?.mime).allowed) continue;
    candidates.push(url);
    candidateSizes[url] = Number(file.size) || 0;
    candidateTypes[url] = String(file?.mime || "");
    if (candidates.length >= 20) break;
  }
  if (!candidates.length) {
    return {
      ok: false,
      reason:
        "This Internet Archive item exposes no complete supported media file.",
    };
  }
  return {
    candidateSizes,
    candidateTypes,
    candidates,
    ok: true,
    pageUrl,
    provider: "internet-archive",
    thumbnail: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
    title: String(metadata?.metadata?.title || identifier),
  };
}

module.exports = { resolveInternetArchive };

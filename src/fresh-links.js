"use strict";

const { classifyMedia, parseHttpUrl } = require("./policy");

// Resolved from something other than the page alone, or never expiring.
const NOT_REFRESHABLE = new Set(["direct-media", "reanime"]);

const pathOf = (url) => parseHttpUrl(url)?.pathname || "";

// What a download should read from. A saved one can predate `links`.
function linksOf(descriptor) {
  const { audioUrl = "", links, subtitleUrl = "", url } = descriptor;
  return links || { audioUrl, subtitleUrl, url };
}

// Looks a download's page up again, because media links expire. Returns the
// download with new links, or null when it is not certain which one it was.
async function withFreshLinks(descriptor, resolvePage) {
  const { height = 0, pageUrl, type } = descriptor;
  // yt-dlp looks these pages up by itself every time.
  if (type === "youtube") return descriptor;
  if (!pageUrl) return null;
  const resolved = await resolvePage(pageUrl, height);
  if (!resolved.ok || NOT_REFRESHABLE.has(resolved.provider)) return null;

  const { candidates, variants = [] } = resolved;
  const wantedPath = pathOf(linksOf(descriptor).url);
  const url =
    [...candidates, ...variants.map((variant) => variant.url)].find(
      (candidate) => pathOf(candidate) === wantedPath,
    ) ||
    variants.find((variant) => height && variant.height === height)?.url ||
    (candidates.length === 1 ? candidates[0] : "");
  if (!url) return null;
  const audioUrl =
    resolved.analysis?.audioSourceUrl || resolved.analysis?.audioUrl || "";
  const isHls = classifyMedia(url, resolved.candidateTypes?.[url]).isHls;
  return {
    ...descriptor,
    links: { audioUrl, subtitleUrl: "", url },
    type: audioUrl ? "merge" : isHls ? "hls" : "direct",
  };
}

module.exports = { linksOf, withFreshLinks };

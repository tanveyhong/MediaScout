"use strict";

const { parseHttpUrl } = require("../policy");

const DOUYIN_PATH = /^\/video\/(\d+)\/?$/;

// Douyin's desktop site needs signed requests, and sends anonymous visitors of
// many videos to its feed instead. The share page meant for phones carries the
// video's details in plain JSON.
const DOUYIN_MOBILE_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 " +
  "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const DOUYIN_SHARE_PATH = /^\/share\/video\/(\d+)\/?$/;
const DOUYIN_VIDEO_URI = /^[A-Za-z0-9_-]+$/;

// A short link answers with a redirect to the video's share page.
async function douyinVideoId(pageUrl, fetchImpl) {
  const parsed = new URL(pageUrl);
  const direct = parsed.pathname.match(DOUYIN_PATH)?.[1];
  if (direct) return direct;
  const response = await fetchImpl(pageUrl, {
    headers: { "User-Agent": DOUYIN_MOBILE_AGENT },
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  const target = parseHttpUrl(
    new URL(response.headers?.get?.("location") || "", pageUrl).href,
  );
  return (
    (target &&
      /(?:^|\.)(?:iesdouyin|douyin)\.com$/i.test(target.hostname) &&
      (target.pathname.match(DOUYIN_SHARE_PATH) ||
        target.pathname.match(DOUYIN_PATH))?.[1]) ||
    ""
  );
}

// The share page's post, or why there is none.
function readDouyinPost(html, videoId) {
  const json = html.match(
    /window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})\s*<\/script>/,
  )?.[1];
  let data = null;
  try {
    data = json ? JSON.parse(json) : null;
  } catch {
    // Reported below like a page without the data.
  }
  const info = Object.values(data?.loaderData || {}).find(
    (entry) => entry?.videoInfoRes,
  )?.videoInfoRes;
  if (!info) return { reason: "Douyin's share page could not be read." };
  const post = (info.item_list || []).find(
    (item) => String(item?.aweme_id) === videoId,
  );
  if (!post) {
    return {
      reason: (info.filter_list || []).length
        ? "This Douyin video was removed or is not public."
        : "Douyin did not return this video.",
    };
  }
  if (post.images?.length) {
    return { reason: "Douyin photo posts are not supported." };
  }
  return { post };
}

function douyinRatio(maxHeight) {
  const height = Number(maxHeight) || 0;
  if (!height || height >= 1080) return "1080p";
  return height >= 720 ? "720p" : "540p";
}

async function resolveDouyinPage(pageUrl, fetchImpl, maxHeight) {
  let videoId;
  let html;
  try {
    videoId = await douyinVideoId(pageUrl, fetchImpl);
    if (!videoId) {
      return {
        ok: false,
        reason: "This Douyin link does not lead to a video.",
      };
    }
    const response = await fetchImpl(
      `https://www.iesdouyin.com/share/video/${videoId}/`,
      {
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent": DOUYIN_MOBILE_AGENT,
        },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!response.ok) {
      return {
        ok: false,
        reason: `Douyin's share page returned HTTP ${response.status}.`,
      };
    }
    html = await response.text();
  } catch {
    return { ok: false, reason: "Douyin could not be reached." };
  }
  const { post, reason } = readDouyinPost(html, videoId);
  if (!post) return { ok: false, reason };
  const uri = String(post.video?.play_addr?.uri || "");
  if (!DOUYIN_VIDEO_URI.test(uri)) {
    return { ok: false, reason: "Douyin did not expose a playable video." };
  }
  // `play` is the original upload; the `playwm` the page links is watermarked.
  const url =
    "https://aweme.snssdk.com/aweme/v1/play/?" +
    new URLSearchParams({
      video_id: uri,
      ratio: douyinRatio(maxHeight),
      line: "0",
    });
  const cover = post.video?.cover?.url_list?.find((item) => parseHttpUrl(item));
  return {
    candidateTypes: { [url]: "video/mp4" },
    candidates: [url],
    ok: true,
    pageUrl: `https://www.douyin.com/video/${videoId}`,
    provider: "douyin",
    thumbnail: String(cover || "").replace(/^http:\/\//i, "https://"),
    title: String(post.desc || "").trim() || `Douyin video ${videoId}`,
  };
}

module.exports = { DOUYIN_PATH, resolveDouyinPage };

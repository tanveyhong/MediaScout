"use strict";

const { parseHttpUrl } = require("../policy");

async function resolveBilibiliPage(pageUrl, bvid, fetchImpl) {
  // This API refuses requests that claim to be a browser without being one.
  const headers = {
    Accept: "application/json",
    Referer: pageUrl,
  };
  const viewResponse = await fetchImpl(
    `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
    { headers, signal: AbortSignal.timeout(15_000) },
  );
  if (!viewResponse.ok) {
    return {
      ok: false,
      reason: `Bilibili metadata returned HTTP ${viewResponse.status}.`,
    };
  }
  const view = await viewResponse.json();
  const cid = view?.data?.cid || view?.data?.pages?.[0]?.cid;
  if (view?.code !== 0 || !cid) {
    return {
      ok: false,
      reason: "This Bilibili video is unavailable or not public.",
    };
  }
  const fetchQuality = async (qn) => {
    const playUrl =
      "https://api.bilibili.com/x/player/playurl?" +
      new URLSearchParams({
        bvid,
        cid: String(cid),
        fnval: "0",
        fourk: "1",
        qn: String(qn),
      });
    const response = await fetchImpl(playUrl, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    return { payload: response.ok ? await response.json() : null, response };
  };
  const initial = await fetchQuality(127);
  const playResponse = initial.response;
  if (!playResponse.ok) {
    return {
      ok: false,
      reason: `Bilibili media returned HTTP ${playResponse.status}.`,
    };
  }
  const play = initial.payload;
  const qualities = play?.data?.accept_quality || [play?.data?.quality];
  const descriptions = play?.data?.accept_description || [];
  const resolvedQualities = await Promise.all(
    qualities.map(async (quality, index) => {
      const result =
        quality === play?.data?.quality
          ? play
          : (await fetchQuality(quality)).payload;
      const progressive = (result?.data?.durl || []).find((item) =>
        parseHttpUrl(item?.url),
      );
      if (!progressive) return null;
      const description = descriptions[index] || `${quality} quality`;
      const match = description.match(/(\d{3,4})P/i);
      return {
        height: match ? Number(match[1]) : 0,
        label: match ? `${match[1]}p` : description,
        quality,
        size: Number(progressive.size) || 0,
        url: progressive.url,
      };
    }),
  );
  const variants = resolvedQualities
    .filter(Boolean)
    .sort((left, right) => right.height - left.height);
  const progressive = variants[0];
  if (play?.code !== 0 || !progressive) {
    return {
      ok: false,
      reason: "Bilibili did not expose a combined public MP4.",
    };
  }
  return {
    candidateSizes: Object.fromEntries(
      variants.map((item) => [item.url, item.size]),
    ),
    candidates: [progressive.url],
    ok: true,
    pageUrl,
    thumbnail: String(view.data.pic || "").replace(/^http:\/\//i, "https://"),
    title: view.data.title || "",
    variants,
  };
}

module.exports = { resolveBilibiliPage };

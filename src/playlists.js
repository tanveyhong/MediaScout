"use strict";

const { pageFailureReason } = require("./failure-reason");
const { parseHttpUrl } = require("./policy");
const { ytDlpJson } = require("./yt-dlp");

const MAX_ENTRIES = 300;
const HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const CHANNEL =
  /^\/(@[^/]+|channel\/[\w-]+|c\/[^/]+|user\/[^/]+)(?:\/(videos|shorts|streams|featured))?\/?$/i;

// Returns "" for anything but a YouTube playlist or channel. A link to a video
// that is in a playlist is a link to that video.
function normalizePlaylistUrl(rawUrl) {
  const value = String(rawUrl || "").trim();
  const parsed = parseHttpUrl(
    /^https?:/i.test(value) ? value : `https://${value}`,
  );
  if (!parsed || !HOSTS.has(parsed.hostname.toLowerCase())) return "";
  if (/^\/playlist\/?$/.test(parsed.pathname)) {
    const list = parsed.searchParams.get("list") || "";
    return /^[\w-]+$/.test(list)
      ? `https://www.youtube.com/playlist?list=${list}`
      : "";
  }
  const channel = parsed.pathname.match(CHANNEL);
  if (!channel) return "";
  const tab = (channel[2] || "videos").toLowerCase();
  return `https://www.youtube.com/${channel[1]}/${tab === "featured" ? "videos" : tab}`;
}

async function listPlaylist(url, extractor = ytDlpJson) {
  let info;
  try {
    info = await extractor(
      url,
      // One more than is shown, to know whether there are more.
      { playlistEnd: MAX_ENTRIES + 1 },
      { timeout: 90_000 },
    );
  } catch (error) {
    return {
      ok: false,
      reason: pageFailureReason(
        error.message,
        "This playlist could not be opened. It may be private or empty.",
      ),
    };
  }
  const listed = (info?.entries || []).filter(Boolean);
  const entries = listed
    .slice(0, MAX_ENTRIES)
    .filter(
      ({ id, live_status: live, title }) =>
        /^[\w-]{11}$/.test(id || "") &&
        !/^\[(?:Private|Deleted) video\]$/i.test(title || "") &&
        !["is_live", "is_upcoming"].includes(live),
    )
    .map(({ duration, id, title }) => ({
      duration: Number(duration) || 0,
      title: title || id,
      url: `https://www.youtube.com/watch?v=${id}`,
    }));
  if (!entries.length) {
    return { ok: false, reason: "This playlist has no videos to save." };
  }
  return {
    ok: true,
    playlist: {
      entries,
      title: info.title || "Playlist",
      truncated: listed.length > MAX_ENTRIES,
    },
  };
}

module.exports = { listPlaylist, normalizePlaylistUrl };

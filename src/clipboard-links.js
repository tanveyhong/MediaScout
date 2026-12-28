"use strict";

const { normalizePublicPage } = require("./page-resolver");
const { normalizePlaylistUrl } = require("./playlists");

// The links in some text that Media Scout can look up, such as the one in a
// share message. Long text is cut, as nothing that size is a list of links.
function supportedLinksIn(text, authorizedDomains = "") {
  const links = String(text)
    .slice(0, 20_000)
    .split(/\s+/)
    .filter(
      (word) =>
        word &&
        (normalizePlaylistUrl(word) ||
          normalizePublicPage(word, { authorizedDomains })),
    );
  return [...new Set(links)];
}

// Offers the supported links copied anywhere, while the user wants that.
// Returns what stops it.
function watchClipboard({
  authorizedDomains,
  clipboard,
  intervalMs = 1_500,
  isWatching,
  offer,
}) {
  let lastText = "";
  const timer = setInterval(() => {
    if (!isWatching()) return;
    const text = clipboard.readText().trim();
    if (!text || text === lastText) return;
    lastText = text;
    const urls = supportedLinksIn(text, authorizedDomains());
    if (urls.length) offer(urls);
  }, intervalMs);
  return () => clearInterval(timer);
}

module.exports = { supportedLinksIn, watchClipboard };

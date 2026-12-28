// The capture list: links being looked up, and what they turned out to hold.

import {
  $,
  element,
  formatBytes,
  hostOf,
  linksIn,
  plural,
  showToast,
} from "./dom.js";
import { forgetDownloadViews, requestDownload } from "./downloads.js";
import { createMediaCard } from "./media-card.js";
import { pickFromPlaylist } from "./playlist-dialog.js";
import { withRights } from "./rights.js";
import { state } from "./state.js";
import { isShown, selectView } from "./views.js";

const LOOKUPS_AT_ONCE = 4;
const resultCount = $("#resultCount");
const totalSizeElement = $("#totalSize");
const emptyState = $("#emptyState");
const resultsList = $("#resultsList");
const selectionBar = $("#selectionBar");
const selectionCount = $("#selectionCount");
const batchUrls = $("#batchUrls");
const batchCaptureButton = $("#batchCaptureButton");
const clipboardSuggestion = $("#clipboardSuggestion");
const clipboardSuggestionText = $("#clipboardSuggestionText");
const forceRefreshButton = $("#forceRefreshButton");
const failedLinks = $("#failedLinks");
const failedList = $("#failedList");
const failedSummary = $("#failedSummary");
const layoutButtons = { grid: $("#gridLayout"), list: $("#listLayout") };
let count = 0;
let totalKnownSize = 0;
const clipboardInbox = [];
// The copied text last put in the bar unasked, so it is offered only once.
let autoPastedText = "";
let autofillTimer;
// Every link of each find, for the selection actions.
const capturedMedia = new Map();
// The card of each Instagram post, which gathers the post's videos.
const capturedInstagramPosts = new Map();

function instagramPostKey(media) {
  try {
    const page = new URL(media.pageUrl);
    if (!/(^|\.)instagram\.com$/i.test(page.hostname)) return "";
    const postId = page.pathname.match(/\/(?:p|reel|reels|tv)\/([^/]+)/i)?.[1];
    const identity = postId || page.searchParams.get("modal_id");
    return identity ? `instagram:${identity.toLowerCase()}` : "";
  } catch {
    return "";
  }
}

const selectedCheckboxes = () => [
  ...resultsList.querySelectorAll(".media-selection:checked"),
];

function updateSelectionBar() {
  const selected = selectedCheckboxes().length;
  selectionBar.hidden = selected === 0;
  selectionCount.textContent = `${selected} selected`;
}

export function updateCount() {
  resultCount.textContent = plural(count, "file");
  totalSizeElement.textContent = totalKnownSize
    ? `· ${formatBytes(totalKnownSize)}`
    : "";
  const empty = !resultsList.children.length;
  emptyState.hidden = !empty;
  resultsList.hidden = empty;
  updateSelectionBar();
}

export function resetCaptureShelf() {
  resultsList.replaceChildren();
  failedList.replaceChildren();
  updateFailedLinks();
  count = 0;
  totalKnownSize = 0;
  capturedMedia.clear();
  capturedInstagramPosts.clear();
  forgetDownloadViews();
  updateCount();
}

// Shows finds as a grid of tiles, or as a compact list.
export function setShelfLayout(layout) {
  const chosen = layout === "list" ? "list" : "grid";
  resultsList.dataset.layout = chosen;
  for (const [name, button] of Object.entries(layoutButtons)) {
    button.setAttribute("aria-pressed", String(name === chosen));
  }
}

// Lets the cards follow a changed preference.
export function applyPreferencesToCards() {
  for (const card of resultsList.children) card.applyPreferences?.();
}

function showDetectedMedia(media) {
  const postKey = instagramPostKey(media);
  const existingCard = postKey && capturedInstagramPosts.get(postKey);
  if (existingCard) {
    existingCard.mergeDetectedMedia(media);
    return;
  }
  capturedMedia.set(media.url, media);
  const card = createMediaCard(media, {
    onMerged: (merged, urls) => {
      for (const url of urls) capturedMedia.set(url, merged);
    },
    onPinned: (pinned) => resultsList.prepend(pinned),
  });
  resultsList.prepend(card);
  if (postKey) {
    card.dataset.instagramPostKey = postKey;
    capturedInstagramPosts.set(postKey, card);
  }
  count += 1;
  totalKnownSize += media.size || 0;
  updateCount();
}

// A row that stands for a link while it is looked up, at the top of the list.
function lookupRow(url) {
  const row = element("article", "", "lookup-card");
  const text = element("div", "", "lookup-text");
  text.append(
    element("strong", `Looking up ${hostOf(url)}…`, "lookup-title"),
    element("small", url, "lookup-url"),
  );
  row.append(
    element("span", "", "lookup-spinner"),
    text,
    element("div", "", "lookup-actions"),
  );
  row.title = url;
  resultsList.prepend(row);
  return row;
}

// Links that could not be read share one banner, which says why when there is
// only one.
function updateFailedLinks() {
  const failed = [...failedList.children];
  failedLinks.hidden = !failed.length;
  if (!failed.length) failedLinks.open = false;
  failedSummary.textContent =
    failed.length === 1
      ? failed[0].querySelector(".lookup-title").textContent
      : `${failed.length} links couldn't be read`;
}

function showLookupFailure(row, url, reason) {
  row.classList.add("failed");
  row.querySelector(".lookup-title").textContent =
    reason || "This link could not be read.";
  const again = element("button", "Try again", "quiet-button");
  again.addEventListener("click", () => {
    row.remove();
    updateFailedLinks();
    captureUrls([url]);
  });
  const dismiss = element("button", "Dismiss", "ghost-button");
  dismiss.addEventListener("click", () => {
    row.remove();
    updateFailedLinks();
  });
  row.querySelector(".lookup-actions").replaceChildren(again, dismiss);
  failedList.prepend(row);
  updateFailedLinks();
}

async function lookUp(url, row) {
  let result;
  try {
    [result] = (await window.mediaScout.batchCapture([url])).results;
  } catch {
    result = null;
  }
  result ||= { ok: false, reason: "Media Scout could not look this up." };
  if (result.ok) row.remove();
  else showLookupFailure(row, url, result.reason);
  updateCount();
  return result;
}

async function savePlaylist(playlist) {
  const picked = await pickFromPlaylist(playlist, {
    audioOnly: state.preferences.audioOnly,
    sizeLimited: Boolean(state.preferences.maxFileSizeMb),
  });
  if (!picked) return;
  const result = await withRights(() =>
    window.mediaScout.downloadPlaylist(picked),
  );
  if (!result?.ok) return;
  await selectView("library");
  showToast(
    result.added
      ? `${plural(result.added, "video")} added to the queue.`
      : "Those videos are already being downloaded.",
  );
}

// Reports how a capture went, and opens any playlists for the user to pick from.
// The rows of links that failed already say why.
async function showCaptureResults(results) {
  const added = results.reduce((sum, item) => sum + (item.added || 0), 0);
  const failed = results.filter((item) => !item.ok);
  const playlists = results.filter((item) => item.playlist);
  if (failed.length) {
    if (added) {
      showToast(
        `${added} added. ${plural(failed.length, "link")} could not be read.`,
      );
    }
  } else if (added) {
    showToast(`${plural(added, "media item")} added.`);
  } else if (!playlists.length) {
    showToast("Already on your shelf.");
  }
  for (const { playlist } of playlists) await savePlaylist(playlist);
}

// Looks each link up on its own, so each row finishes as soon as it can.
export async function captureUrls(urls) {
  if (!isShown("browser")) selectView("browser");
  // Prepended last first, so they read in the order given.
  const jobs = [...urls]
    .reverse()
    .map((url) => ({ row: lookupRow(url), url }))
    .reverse();
  updateCount();
  const results = [];
  const work = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      results.push(await lookUp(job.url, job.row));
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(LOOKUPS_AT_ONCE, jobs.length) }, work),
  );
  await showCaptureResults(results);
}

window.mediaScout.onDetected(showDetectedMedia);

$("#dismissFailed").addEventListener("click", (event) => {
  // The button sits in the banner's summary, which would open it too.
  event.preventDefault();
  failedList.replaceChildren();
  updateFailedLinks();
});

for (const [name, button] of Object.entries(layoutButtons)) {
  button.addEventListener("click", async () => {
    setShelfLayout(name);
    const result = await window.mediaScout.updatePreferences({
      shelfLayout: name,
    });
    state.preferences = result.preferences;
  });
}
resultsList.addEventListener("change", updateSelectionBar);

batchUrls.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey) return;
  event.preventDefault();
  batchCaptureButton.click();
});

batchCaptureButton.addEventListener("click", () => {
  if (!batchUrls.value.trim()) return;
  const urls = linksIn(batchUrls.value);
  if (!urls.length) {
    showToast("No links found in that text.");
    return;
  }
  batchUrls.value = "";
  captureUrls(urls);
});

function fillPasteBar(links) {
  batchUrls.value = links.join(" ");
  batchUrls.scrollLeft = 0;
  const bar = batchUrls.closest(".paste-bar");
  bar.classList.add("autofilled");
  clearTimeout(autofillTimer);
  autofillTimer = setTimeout(() => bar.classList.remove("autofilled"), 1_200);
}

$("#pasteClipboard").addEventListener("click", async () => {
  const { text } = await window.mediaScout.readClipboard();
  const links = linksIn(text);
  if (!links.length) {
    showToast("The clipboard has no links.");
    return;
  }
  autoPastedText = text;
  const typed = linksIn(batchUrls.value);
  fillPasteBar([...new Set([...typed, ...links])]);
  batchUrls.focus();
});

// Coming back to the window with a supported link copied puts it in the bar,
// ready for Enter. Never over what the user typed, and once per copy.
export async function offerCopiedLink() {
  if (state.preferences?.clipboardMode !== "fill" || batchUrls.value.trim()) {
    return;
  }
  const { text, supported } = await window.mediaScout.readClipboard();
  if (!supported.length || text === autoPastedText) return;
  if (batchUrls.value.trim()) return;
  autoPastedText = text;
  fillPasteBar(supported);
}
window.addEventListener("focus", offerCopiedLink);

let dropTimer;
document.addEventListener("dragover", (event) => {
  event.preventDefault();
  const types = event.dataTransfer.types;
  const isLink =
    types.includes("text/uri-list") || types.includes("text/plain");
  event.dataTransfer.dropEffect = isLink ? "copy" : "none";
  document.body.classList.toggle("dropping", isLink);
  // Fires all the time during a drag, but nothing reliable says that it left.
  clearTimeout(dropTimer);
  dropTimer = setTimeout(() => document.body.classList.remove("dropping"), 300);
});
document.addEventListener("drop", async (event) => {
  event.preventDefault();
  document.body.classList.remove("dropping");
  const urls = linksIn(
    ["text/uri-list", "text/plain"]
      .map((type) => event.dataTransfer.getData(type))
      .join("\n"),
  );
  if (!urls.length) {
    showToast("Drop a web link to capture it.");
    return;
  }
  await captureUrls(urls);
});

window.mediaScout.onClipboardSuggestion(({ urls }) => {
  for (const url of urls) {
    if (!clipboardInbox.includes(url)) clipboardInbox.push(url);
  }
  clipboardSuggestionText.textContent = `${plural(clipboardInbox.length, "copied link")} waiting to be added`;
  clipboardSuggestion.hidden = false;
});
$("#acceptClipboardButton").addEventListener("click", async () => {
  clipboardSuggestion.hidden = true;
  await captureUrls(clipboardInbox.splice(0));
});
$("#dismissClipboardButton").addEventListener("click", () => {
  clipboardSuggestion.hidden = true;
  clipboardInbox.length = 0;
});

const isEditable = (target) =>
  Boolean(target?.isContentEditable) ||
  ["INPUT", "SELECT", "TEXTAREA"].includes(target?.tagName);

// Ctrl+L goes to the link bar. Ctrl+V anywhere but a text field adds the
// copied links straight away.
document.addEventListener("keydown", async (event) => {
  if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
  const key = event.key.toLowerCase();
  if (key === "l") {
    event.preventDefault();
    batchUrls.focus();
    batchUrls.select();
    return;
  }
  if (key !== "v" || isEditable(event.target)) return;
  if (document.querySelector("dialog[open]")) return;
  event.preventDefault();
  const { text } = await window.mediaScout.readClipboard();
  const links = linksIn(text);
  if (!links.length) {
    showToast("The clipboard has no links.");
    return;
  }
  autoPastedText = text;
  if (linksIn(batchUrls.value).every((link) => links.includes(link))) {
    batchUrls.value = "";
  }
  await captureUrls(links);
});

$("#selectAllMedia").addEventListener("click", () => {
  const checkboxes = [...resultsList.querySelectorAll(".media-selection")];
  const shouldSelect = checkboxes.some((checkbox) => !checkbox.checked);
  for (const checkbox of checkboxes) checkbox.checked = shouldSelect;
  updateSelectionBar();
});

$("#saveSelectedMedia").addEventListener("click", async () => {
  const selected = selectedCheckboxes().map((checkbox) =>
    checkbox.closest(".media-card"),
  );
  if (!selected.length) return showToast("Select at least one captured item.");
  if (!state.rightsConfirmed) {
    showToast("Save one item first to confirm download rights.");
    return;
  }
  for (const card of selected) {
    await requestDownload(card.selectedMedia(), card.setDownloadState);
  }
  showToast(`Queued ${selected.length} selected item(s).`);
});

$("#dismissSelectedMedia").addEventListener("click", () => {
  for (const checkbox of selectedCheckboxes()) {
    const card = checkbox.closest(".media-card");
    const media = capturedMedia.get(card.dataset.mediaUrl);
    capturedMedia.delete(card.dataset.mediaUrl);
    for (const variant of media?.variants || []) {
      capturedMedia.delete(variant.url);
    }
    if (
      card.dataset.instagramPostKey &&
      capturedInstagramPosts.get(card.dataset.instagramPostKey) === card
    ) {
      capturedInstagramPosts.delete(card.dataset.instagramPostKey);
    }
    count -= 1;
    totalKnownSize -= media?.size || 0;
    card.remove();
  }
  updateCount();
});

$("#exportSelectedMedia").addEventListener("click", async () => {
  const selected = selectedCheckboxes()
    .map((checkbox) =>
      capturedMedia.get(checkbox.closest(".media-card").dataset.mediaUrl),
    )
    .filter(Boolean);
  if (!selected.length) return showToast("Select media to export.");
  const result = await window.mediaScout.exportMediaMetadata(selected);
  if (result.ok) showToast("Capture metadata exported.");
});

$("#clearButton").addEventListener("click", async () => {
  resetCaptureShelf();
  await window.mediaScout.clearMedia();
});

forceRefreshButton.addEventListener("click", async () => {
  forceRefreshButton.disabled = true;
  const result = await window.mediaScout.forceRefresh();
  if (result.ok) {
    showToast("Refreshing the active browser tab…");
    setTimeout(() => {
      forceRefreshButton.disabled = false;
    }, 1_500);
    return;
  }
  forceRefreshButton.disabled = false;
  showToast(result.message);
});

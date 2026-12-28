// A row of the capture list: one find, its quality choices and its download.

import { $, formatBytes, showToast } from "./dom.js";
import {
  downloadKey,
  registerDownloadView,
  requestDownload,
} from "./downloads.js";
import { defaultSubtitle, openPreview } from "./preview.js";
import { state } from "./state.js";

const resultTemplate = $("#resultTemplate");

function qualityOption(item) {
  const height = item.height || item.analysis?.height || 0;
  return {
    label: item.label || (height ? `${height}p` : "Best available"),
    height,
    size: item.size || 0,
    url: item.url,
    analysis: item.analysis,
  };
}

const toQualityOptions = (item) =>
  item.variants?.length
    ? item.variants.map(qualityOption)
    : [qualityOption(item)];

// One option per link, best first.
const orderedQualityOptions = (items) =>
  [
    ...new Map(
      items.filter((item) => item.url).map((item) => [item.url, item]),
    ).values(),
  ].sort((left, right) => (right.height || 0) - (left.height || 0));

// `onMerged` hears of links that now belong to this card, and `onPinned` of a
// card that should move to the top.
export function createMediaCard(media, { onMerged, onPinned }) {
  const fragment = resultTemplate.content.cloneNode(true);
  const card = fragment.querySelector(".media-card");
  const selection = document.createElement("input");
  selection.type = "checkbox";
  selection.className = "media-selection";
  selection.setAttribute("aria-label", "Select captured media");
  card.prepend(selection);
  card.dataset.mediaUrl = media.url;
  const isAudio = media.mime.startsWith("audio/");
  const type = isAudio ? "Audio" : "Video";
  const previewTile = fragment.querySelector(".preview-tile");
  const thumbnail = fragment.querySelector(".media-thumbnail");
  const qualityControl = fragment.querySelector(".quality-control");
  const qualitySelect = fragment.querySelector(".quality-select");
  const subtitleSelect = fragment.querySelector(".subtitle-select");
  const sizeElement = fragment.querySelector(".media-size");
  const sourceElement = fragment.querySelector(".media-source");
  const downloadButton = fragment.querySelector(".download-button");
  const cancelDownloadButton = fragment.querySelector(".cancel-download");
  const pauseDownloadButton = fragment.querySelector(".pause-download");
  const downloadLabel = fragment.querySelector(".download-label");
  const downloadStatusLabel = fragment.querySelector(".download-status-label");
  const downloadPercent = fragment.querySelector(".download-percent");
  const downloadFill = fragment.querySelector(".download-fill");
  let cardMedia = media;
  let variants = media.variants?.length
    ? media.variants
    : [qualityOption(media)];
  const subtitleTracks = isAudio ? [] : media.subtitles || [];
  let busy = false;
  let qualityPicked = false;

  const setDownloadState = ({
    detail = "",
    mode = "idle",
    percent = 0,
  } = {}) => {
    card.dataset.downloadState = mode;
    downloadButton.disabled = ["preparing", "downloading"].includes(mode);
    // Cancel and Pause act on the selected quality, so it has to stay.
    busy = ["queued", "preparing", "downloading"].includes(mode);
    qualitySelect.disabled = busy;
    subtitleSelect.disabled = busy || qualitySelect.value === "audio";
    cancelDownloadButton.hidden = !busy;
    pauseDownloadButton.hidden = mode !== "downloading";
    downloadFill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
    downloadPercent.textContent =
      mode === "downloading" ? `${Math.round(percent)}%` : "";
    if (mode === "queued") {
      downloadLabel.textContent = "Queued";
      downloadStatusLabel.textContent =
        "Waiting for an available download slot";
    } else if (mode === "preparing") {
      downloadLabel.textContent = "Preparing";
      downloadStatusLabel.textContent = "Preparing download…";
    } else if (mode === "downloading") {
      downloadLabel.textContent = "Downloading";
      downloadStatusLabel.textContent = detail || "Downloading media";
    } else if (mode === "saved") {
      downloadLabel.textContent = "Saved";
      downloadStatusLabel.textContent = "Saved to your download folder";
      downloadPercent.textContent = "100%";
      downloadFill.style.width = "100%";
    } else if (mode === "error") {
      downloadLabel.textContent = "Try again";
      downloadStatusLabel.textContent = detail || "Download failed";
      downloadStatusLabel.title = downloadStatusLabel.textContent;
    } else {
      downloadLabel.textContent = "Save";
      downloadStatusLabel.textContent = "";
      downloadPercent.textContent = "";
      downloadFill.style.width = "0%";
    }
  };
  const defaultVideo = () =>
    Math.max(
      variants.findIndex((variant) => variant.url === media.url),
      0,
    );
  // The one the resolver chose, unless the preferences rule it out.
  const defaultQuality = () => {
    if (state.preferences.audioOnly && !isAudio) return "audio";
    const chosen = variants.findIndex((variant) => variant.url === media.url);
    const limit = Number(state.preferences.maxHeight) || Infinity;
    const fits = (variant) => (variant?.height || 0) <= limit;
    if (chosen >= 0 && fits(variants[chosen])) return String(chosen);
    return String(Math.max(variants.findIndex(fits), 0));
  };
  const selectedMedia = () => {
    const audioOnly = qualitySelect.value === "audio";
    const variant =
      variants[Number(audioOnly ? defaultVideo() : qualitySelect.value) || 0];
    return {
      ...cardMedia,
      ...variant,
      analysis: cardMedia.analysis && {
        ...cardMedia.analysis,
        ...variant.analysis,
      },
      audioOnly,
      subtitle: audioOnly ? null : subtitleTracks[subtitleSelect.value],
      variants,
    };
  };
  const showCodec = ({ height, videoCodec }) => {
    sourceElement.textContent = `${videoCodec.split(".")[0].toUpperCase()}${height ? ` · ${height}p` : ""}`;
  };
  const updateVariantDetails = () => {
    const selected = selectedMedia();
    sizeElement.textContent = selected.audioOnly
      ? "MP3"
      : formatBytes(selected.size);
    subtitleSelect.disabled = selected.audioOnly;
    if (selected.analysis?.videoCodec) showCodec(selected.analysis);
  };
  const setVariants = (nextVariants, selected = "") => {
    variants = nextVariants;
    qualitySelect.replaceChildren();
    variants.forEach((variant, index) => {
      qualitySelect.append(
        new Option(variant.label || `Option ${index + 1}`, String(index)),
      );
      registerDownloadView(variant.url, setDownloadState);
      if (!isAudio) {
        registerDownloadView(
          downloadKey({ audioOnly: true, url: variant.url }),
          setDownloadState,
        );
      }
    });
    if (!isAudio) qualitySelect.append(new Option("Audio only (MP3)", "audio"));
    qualityControl.classList.toggle(
      "single-quality",
      qualitySelect.options.length === 1,
    );
    const kept = variants.findIndex((variant) => variant.url === selected);
    qualitySelect.value =
      selected === "audio"
        ? "audio"
        : qualityPicked && kept >= 0
          ? String(kept)
          : defaultQuality();
    updateVariantDetails();
  };

  // Another link of the same post adds its qualities to this card.
  card.mergeDetectedMedia = (nextMedia) => {
    const selected =
      qualitySelect.value === "audio" ? "audio" : selectedMedia().url;
    const mergedVariants = orderedQualityOptions([
      ...variants,
      ...toQualityOptions(nextMedia),
    ]);
    cardMedia = {
      ...cardMedia,
      variants: mergedVariants,
      size: Math.max(cardMedia.size || 0, nextMedia.size || 0),
    };
    onMerged(cardMedia, [card.dataset.mediaUrl, nextMedia.url]);
    setVariants(mergedVariants, qualityPicked ? selected : "");
  };
  card.selectedMedia = selectedMedia;
  card.setDownloadState = setDownloadState;
  // Follows a changed preference, unless a quality was picked for this one.
  card.applyPreferences = () => {
    if (!qualityPicked && !busy) setVariants(variants);
  };

  if (subtitleTracks.length) {
    subtitleSelect.hidden = false;
    subtitleSelect.append(new Option("No subtitles", ""));
    subtitleTracks.forEach((track, index) =>
      subtitleSelect.append(
        new Option(track.language || `Subtitles ${index + 1}`, String(index)),
      ),
    );
    const index = subtitleTracks.indexOf(defaultSubtitle(subtitleTracks));
    subtitleSelect.value = index < 0 ? "" : String(index);
  }
  setVariants(variants);
  qualitySelect.addEventListener("change", () => {
    qualityPicked = true;
    updateVariantDetails();
  });

  // A frame of the video stands in for a missing or broken thumbnail.
  const addVideoThumbnail = () => {
    if (isAudio || previewTile.querySelector(".media-thumbnail-video")) return;
    const videoThumbnail = document.createElement("video");
    videoThumbnail.className = "media-thumbnail media-thumbnail-video";
    videoThumbnail.muted = true;
    videoThumbnail.playsInline = true;
    videoThumbnail.preload = "metadata";
    videoThumbnail.src = media.url;
    videoThumbnail.addEventListener("loadeddata", () => {
      previewTile.classList.add("has-thumbnail", "has-video-thumbnail");
      if (videoThumbnail.duration > 0.2) videoThumbnail.currentTime = 0.15;
    });
    videoThumbnail.addEventListener("error", () => {
      videoThumbnail.remove();
      previewTile.classList.remove("has-thumbnail", "has-video-thumbnail");
    });
    previewTile.prepend(videoThumbnail);
  };
  card.classList.toggle("is-audio", isAudio);
  if (media.thumbnail) {
    thumbnail.addEventListener("load", () =>
      previewTile.classList.add("has-thumbnail"),
    );
    thumbnail.addEventListener("error", () => {
      thumbnail.removeAttribute("src");
      thumbnail.hidden = true;
      addVideoThumbnail();
    });
    thumbnail.src = media.thumbnail;
  } else {
    addVideoThumbnail();
  }

  fragment.querySelector(".media-type").textContent = media.extension || type;
  const pinMedia = fragment.querySelector(".media-pin");
  pinMedia.addEventListener("click", () => {
    const pinned = card.classList.toggle("pinned");
    pinMedia.title = pinned ? "Unpin" : "Pin to top";
    pinMedia.setAttribute("aria-label", pinMedia.title);
    pinMedia.setAttribute("aria-pressed", String(pinned));
    if (pinned) onPinned(card);
  });
  fragment.querySelector(".media-time").textContent = new Date(
    media.detectedAt,
  ).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const name = fragment.querySelector(".media-host");
  name.textContent = media.title || media.hostname;
  name.title = name.textContent;
  if (!media.analysis?.videoCodec) {
    sourceElement.textContent =
      media.source || media.pageHost || "Direct source";
  }
  previewTile.addEventListener("click", () => openPreview(selectedMedia()));
  downloadButton.addEventListener("click", () =>
    requestDownload(selectedMedia(), setDownloadState),
  );
  cancelDownloadButton.addEventListener("click", () =>
    window.mediaScout.cancelDownload(downloadKey(selectedMedia())),
  );
  pauseDownloadButton.addEventListener("click", async () => {
    const result = await window.mediaScout.togglePauseDownload(
      downloadKey(selectedMedia()),
    );
    if (!result.ok) {
      showToast(result.message);
      return;
    }
    pauseDownloadButton.textContent = result.paused ? "Resume" : "Pause";
  });
  updateVariantDetails();
  return card;
}

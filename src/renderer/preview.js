// The preview dialog, which plays a find before it is saved.

import { $, formatBytes } from "./dom.js";
import { requestDownload } from "./downloads.js";

const previewDialog = $("#previewDialog");
const videoPreview = $("#videoPreview");
const audioPreview = $("#audioPreview");
const audioPreviewWrap = $("#audioPreviewWrap");
const previewError = $("#previewError");
const previewTitle = $("#previewTitle");
const previewHost = $("#previewHost");
const previewMeta = $("#previewMeta");
let activePreview = null;
let previewCodecTimer;
let previewCompatibilityAttempted = false;
let previewFrameDecoded = false;

const CANNOT_PREVIEW =
  "This source cannot be previewed directly, but it may still be saved.";

export function defaultSubtitle(tracks = []) {
  const withUrl = tracks.filter((track) => track.url);
  return (
    withUrl.find((track) => track.default) ||
    withUrl.find(
      (track) =>
        /^English\b/i.test(track.language || "") &&
        !/Forced/i.test(track.language || ""),
    ) ||
    withUrl[0]
  );
}

function showPreviewMessage(message, loading = false) {
  previewError.textContent = message;
  previewError.style.display = "grid";
  previewError.classList.toggle("loading", loading);
}

function hidePreviewMessage() {
  previewError.classList.remove("loading");
  previewError.style.display = "none";
}

// Chromium cannot play HLS, nor HEVC or AV1 on every PC, so ffmpeg makes a copy
// that it can.
function showCompatiblePreview(media) {
  previewCompatibilityAttempted = true;
  videoPreview.pause();
  videoPreview.style.display = "none";
  showPreviewMessage("Loading preview…", true);
  window.mediaScout
    .prepareCompatiblePreview(media.url, media.analysis?.audioUrl)
    .then((result) => {
      if (activePreview !== media) return;
      previewError.classList.remove("loading");
      if (!result.ok) {
        previewError.textContent =
          "Preview unavailable. You can still save the media.";
        return;
      }
      videoPreview.style.display = "block";
      videoPreview.src = result.url;
      videoPreview.load();
      videoPreview.play().catch(() => {});
    });
}

function closePreview() {
  clearTimeout(previewCodecTimer);
  previewError.classList.remove("loading");
  videoPreview.pause();
  audioPreview.pause();
  videoPreview.removeAttribute("src");
  videoPreview.querySelectorAll("track").forEach((track) => track.remove());
  audioPreview.removeAttribute("src");
  videoPreview.load();
  audioPreview.load();
  activePreview = null;
  previewDialog.close();
}

export function openPreview(media) {
  clearTimeout(previewCodecTimer);
  previewCompatibilityAttempted = false;
  previewFrameDecoded = false;
  activePreview = media;
  const isAudio = media.mime.startsWith("audio/");
  previewTitle.textContent =
    media.title || `${isAudio ? "Audio" : "Video"} preview`;
  previewHost.textContent = media.label || (isAudio ? "Audio" : "Video");
  previewMeta.textContent = `${media.extension || media.mime} • ${formatBytes(media.size)}`;
  previewError.textContent = "";
  hidePreviewMessage();
  videoPreview.style.display = isAudio ? "none" : "block";
  audioPreviewWrap.style.display = isAudio ? "flex" : "none";

  const player = isAudio ? audioPreview : videoPreview;
  const subtitle = media.subtitle || defaultSubtitle(media.subtitles);
  videoPreview.querySelectorAll("track").forEach((track) => track.remove());
  if (!isAudio && subtitle?.url) {
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.label = subtitle.language || "Subtitle";
    track.srclang = /^English\b/i.test(track.label) ? "en" : "und";
    track.src = subtitle.url;
    track.default = true;
    videoPreview.append(track);
  }
  previewDialog.showModal();
  const videoCodec = media.analysis?.videoCodec || "";
  const isHls =
    media.extension === ".m3u8" ||
    ["application/vnd.apple.mpegurl", "application/x-mpegurl"].includes(
      media.mime,
    );
  if (
    !isAudio &&
    (isHls || (videoCodec && !/^(?:h264|avc)/i.test(videoCodec)))
  ) {
    showCompatiblePreview(media);
    return;
  }
  player.src = media.url;
  if (!isAudio && media.analysis?.audioUrl) {
    audioPreview.src = media.analysis.audioUrl;
    audioPreview.load();
  }
  player.load();
  player.play().catch(() => {});
}

videoPreview.addEventListener("error", () => {
  if (activePreview && !activePreview.mime.startsWith("audio/")) {
    videoPreview.style.display = "none";
    showPreviewMessage(CANNOT_PREVIEW);
  }
});
videoPreview.addEventListener("canplay", hidePreviewMessage);
videoPreview.addEventListener("playing", () => {
  clearTimeout(previewCodecTimer);
  previewFrameDecoded = false;
  if (activePreview?.analysis?.audioUrl) {
    audioPreview.currentTime = videoPreview.currentTime;
    audioPreview.playbackRate = videoPreview.playbackRate;
    audioPreview.volume = videoPreview.volume;
    audioPreview.muted = videoPreview.muted;
    audioPreview.play().catch(() => {});
  }
  if (typeof videoPreview.requestVideoFrameCallback === "function") {
    videoPreview.requestVideoFrameCallback(() => {
      previewFrameDecoded = true;
    });
  } else {
    previewFrameDecoded = videoPreview.videoWidth > 0;
  }
  // Playing without a picture means this PC cannot decode the video's codec.
  previewCodecTimer = setTimeout(() => {
    if (
      activePreview &&
      (videoPreview.videoWidth === 0 || !previewFrameDecoded) &&
      !previewCompatibilityAttempted
    ) {
      showCompatiblePreview(activePreview);
    }
  }, 1400);
});

// A separate audio track follows the video.
videoPreview.addEventListener("pause", () => audioPreview.pause());
videoPreview.addEventListener("seeking", () => {
  if (activePreview?.analysis?.audioUrl) {
    audioPreview.currentTime = videoPreview.currentTime;
  }
});
videoPreview.addEventListener("ratechange", () => {
  audioPreview.playbackRate = videoPreview.playbackRate;
});
videoPreview.addEventListener("volumechange", () => {
  audioPreview.volume = videoPreview.volume;
  audioPreview.muted = videoPreview.muted;
});
audioPreview.addEventListener("error", () => {
  if (activePreview && activePreview.mime.startsWith("audio/")) {
    audioPreviewWrap.style.display = "none";
    showPreviewMessage(CANNOT_PREVIEW);
  }
});
audioPreview.addEventListener("canplay", hidePreviewMessage);

$("#closePreviewButton").addEventListener("click", closePreview);
previewDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closePreview();
});
previewDialog.addEventListener("click", (event) => {
  if (event.target === previewDialog) closePreview();
});
$("#previewDownloadButton").addEventListener("click", async () => {
  if (!activePreview) return;
  await requestDownload(activePreview);
});

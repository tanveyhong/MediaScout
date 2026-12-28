// Starting downloads, and showing their progress wherever they appear.

import { formatBytes, showToast } from "./dom.js";
import {
  refreshHistoryIfShown,
  refreshQueueIfShown,
  showQueueProgress,
} from "./library.js";
import { withRights } from "./rights.js";
import { state } from "./state.js";

// What shows each download, by the URL the app reports its progress under.
const downloadViews = new Map();
const progressSamples = new Map();

export function registerDownloadView(url, update) {
  if (!downloadViews.has(url)) downloadViews.set(url, new Set());
  downloadViews.get(url).add(update);
}

export function forgetDownloadViews() {
  downloadViews.clear();
}

function updateDownloadViews(url, downloadState) {
  for (const update of downloadViews.get(url) || []) update(downloadState);
}

// The URL that the app reports this download's progress under.
export function downloadKey({ audioOnly, url }) {
  if (!audioOnly) return url;
  const key = new URL(url);
  key.hash = "audio";
  return key.href;
}

export async function requestDownload(media, setDownloadState = () => {}) {
  if (
    state.preferences.maxFileSizeMb &&
    !media.audioOnly &&
    media.size > Number(state.preferences.maxFileSizeMb) * 1024 * 1024
  ) {
    showToast("This file exceeds your configured size limit.");
    return;
  }
  setDownloadState({ mode: "preparing" });
  const { subtitle } = media;
  const result = await withRights(
    () =>
      window.mediaScout.downloadMedia({
        audioOnly: media.audioOnly,
        audioUrl: media.analysis?.audioUrl,
        height: media.height,
        pageUrl: media.pageUrl,
        subtitle: subtitle?.code && {
          auto: subtitle.auto,
          code: subtitle.code,
        },
        subtitleUrl: subtitle?.url,
        title: media.title,
        url: media.url,
      }),
    () => setDownloadState({ mode: "idle" }),
  );
  if (result && !result.ok) {
    setDownloadState({ detail: result.message, mode: "error" });
  }
}

// Speed and time left, from the app's figures or worked out from two samples.
function progressDetail(download) {
  if (download.phase) return download.phase;
  if (download.speed || download.eta) {
    return [download.speed, download.eta && `ETA ${download.eta}`]
      .filter(Boolean)
      .join(" · ");
  }
  if (!download.receivedBytes) return "";
  const now = Date.now();
  const previous = progressSamples.get(download.url);
  progressSamples.set(download.url, {
    at: now,
    bytes: download.receivedBytes,
  });
  if (!previous || now <= previous.at) return "";
  const bytesPerSecond =
    ((download.receivedBytes - previous.bytes) * 1000) / (now - previous.at);
  const etaSeconds =
    bytesPerSecond > 0 && download.totalBytes
      ? Math.round(
          (download.totalBytes - download.receivedBytes) / bytesPerSecond,
        )
      : 0;
  // Nothing arrived between the two samples, so there is no speed to show.
  if (bytesPerSecond <= 0) return "";
  return `${formatBytes(bytesPerSecond)}/s${etaSeconds ? ` · ETA ${etaSeconds}s` : ""}`;
}

window.mediaScout.onDownloadStarted((download) => {
  refreshQueueIfShown();
  updateDownloadViews(download.url, { mode: "downloading", percent: 0 });
  showToast(`Downloading ${download.filename}…`);
});

window.mediaScout.onDownloadQueued((download) => {
  updateDownloadViews(download.url, { mode: "queued", percent: 0 });
});

window.mediaScout.onDownloadProgress((download) => {
  const percent =
    download.percent ??
    (download.totalBytes
      ? (download.receivedBytes / download.totalBytes) * 100
      : 0);
  const detail = progressDetail(download);
  updateDownloadViews(download.url, { detail, mode: "downloading", percent });
  showQueueProgress(
    download.url,
    ["Downloading", percent && `${Math.round(percent)}%`, detail]
      .filter(Boolean)
      .join(" · "),
  );
});

window.mediaScout.onDownloadFinished((download) => {
  refreshHistoryIfShown();
  setTimeout(refreshQueueIfShown, 200);
  const modes = { cancelled: "idle", completed: "saved" };
  updateDownloadViews(download.url, {
    detail: download.reason,
    mode: modes[download.state] || "error",
    percent: download.state === "completed" ? 100 : 0,
  });
  showToast(
    download.state === "completed"
      ? `Saved ${download.filename}`
      : download.state === "cancelled"
        ? "Download cancelled."
        : download.reason || "Download failed.",
    download.reason ? 5_000 : undefined,
  );
});

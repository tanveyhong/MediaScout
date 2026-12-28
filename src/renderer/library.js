// The Downloads page: the queue, and the history of finished downloads.

import { $, element, formatBytes, showToast } from "./dom.js";
import { captureUrls } from "./shelf.js";
import { isShown, selectView, whenShown } from "./views.js";

const downloadQueueList = $("#downloadQueueList");
const pauseAllDownloadsButton = $("#pauseAllDownloads");
const cancelAllDownloadsButton = $("#cancelAllDownloads");
const historySearch = $("#historySearch");
const historyState = $("#historyState");
const historySort = $("#historySort");
const historyList = $("#historyList");
const clearHistoryButton = $("#clearHistoryButton");
let historyEntries = [];
// The status line of each active download in the queue, by URL.
const queueProgress = new Map();

export function showQueueProgress(url, text) {
  const status = queueProgress.get(url);
  if (status) status.textContent = text;
}

async function refreshDownloadQueue() {
  const queue = await window.mediaScout.getDownloadQueue();
  const jobs = [...queue.active, ...queue.queued];
  downloadQueueList.replaceChildren();
  queueProgress.clear();
  pauseAllDownloadsButton.hidden = !queue.active.length;
  cancelAllDownloadsButton.hidden = !jobs.length;
  for (const job of jobs) {
    const card = element("article", "", "history-card");
    const details = element("div");
    details.append(
      element("strong", job.title || new URL(job.url).hostname),
      element("small", job.state === "active" ? "Downloading" : "Queued"),
    );
    card.append(details);
    const actions = element("div", "", "history-actions");
    const cancel = element("button", "Cancel", "quiet-button");
    cancel.addEventListener("click", () =>
      window.mediaScout.cancelDownload(job.url),
    );
    if (job.state === "active") {
      queueProgress.set(job.url, details.lastChild);
    } else {
      for (const direction of ["up", "down"]) {
        const button = element(
          "button",
          direction === "up" ? "Move up" : "Move down",
          "quiet-button",
        );
        button.addEventListener("click", async () => {
          await window.mediaScout.reorderDownload(job.id, direction);
          await refreshDownloadQueue();
        });
        actions.append(button);
      }
    }
    actions.append(cancel);
    card.append(actions);
    downloadQueueList.append(card);
  }
}

const HISTORY_STATES = {
  cancelled: "Cancelled",
  completed: "Saved",
  interrupted: "Failed",
};

function historyCard(entry) {
  const card = element("article", "", `history-card state-${entry.state}`);
  const details = element("div", "", "history-details");
  details.append(
    element("strong", entry.title || entry.filename),
    element(
      "span",
      `${HISTORY_STATES[entry.state] || entry.state} · ${new Date(entry.completedAt).toLocaleString()} · ${formatBytes(entry.size)}`,
    ),
    element("small", entry.pageUrl || entry.sourceUrl || ""),
  );
  if (entry.state === "interrupted" && entry.reason) {
    details.append(element("span", entry.reason, "failure-reason"));
  }
  const actions = element("div", "", "history-actions");
  card.append(details, actions);
  if (entry.request) {
    const again = element("button", "Try again", "primary-button");
    again.addEventListener("click", async () => {
      again.disabled = true;
      const result = await window.mediaScout.retryDownload(entry.id);
      if (!result.ok) showToast(result.message || "This can't be retried.");
      await refreshDownloadQueue();
    });
    actions.append(again);
  }
  if (entry.path) {
    const open = element("button", "Open file", "primary-button");
    open.addEventListener("click", () =>
      window.mediaScout.openFile(entry.path),
    );
    const show = element("button", "Show in folder", "quiet-button");
    show.addEventListener("click", () =>
      window.mediaScout.showFile(entry.path),
    );
    actions.append(open, show);
  }
  if (entry.pageUrl) {
    const retry = element("button", "Resolve again", "quiet-button");
    retry.addEventListener("click", async () => {
      await selectView("browser");
      await captureUrls([entry.pageUrl]);
    });
    actions.append(retry);
  }
  return card;
}

function renderHistory() {
  const query = historySearch.value.trim().toLowerCase();
  const entries = historyEntries
    .filter(
      (entry) =>
        (!historyState.value || entry.state === historyState.value) &&
        [entry.title, entry.filename, entry.pageUrl, entry.state]
          .join(" ")
          .toLowerCase()
          .includes(query),
    )
    .sort((left, right) => {
      if (historySort.value === "largest") return right.size - left.size;
      const direction = historySort.value === "oldest" ? 1 : -1;
      return (
        direction *
        (new Date(left.completedAt).getTime() -
          new Date(right.completedAt).getTime())
      );
    });
  historyList.replaceChildren(...entries.map(historyCard));
  if (!entries.length) {
    historyList.append(element("p", "No matching downloads."));
  }
}

async function refreshHistory() {
  historyEntries = await window.mediaScout.getHistory();
  renderHistory();
}

export function refreshQueueIfShown() {
  if (isShown("library")) refreshDownloadQueue();
}

export function refreshHistoryIfShown() {
  if (isShown("library")) refreshHistory();
}

whenShown("library", () =>
  Promise.all([refreshDownloadQueue(), refreshHistory()]),
);

pauseAllDownloadsButton.addEventListener("click", async () => {
  const result = await window.mediaScout.pauseAllDownloads();
  showToast(`Paused ${result.paused} active download(s).`);
  await refreshDownloadQueue();
});

cancelAllDownloadsButton.addEventListener("click", async () => {
  await window.mediaScout.cancelAllDownloads();
  await refreshDownloadQueue();
});

historySearch.addEventListener("input", renderHistory);
historyState.addEventListener("change", renderHistory);
historySort.addEventListener("change", renderHistory);
clearHistoryButton.addEventListener("click", async () => {
  await window.mediaScout.clearHistory();
  await refreshHistory();
});

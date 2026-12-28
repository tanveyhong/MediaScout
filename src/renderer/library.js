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

const ordinal = (number) =>
  `${number}${{ 1: "st", 2: "nd", 3: "rd" }[number % 100 > 10 && number % 100 < 14 ? 0 : number % 10] || "th"}`;

const CHEVRONS = { down: "m6 9 6 6 6-6", up: "m6 15 6-6 6 6" };

function moveButton(direction) {
  const button = element("button", "", "icon-button");
  const label = direction === "up" ? "Move up" : "Move down";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${CHEVRONS[direction]}"/></svg>`;
  return button;
}

async function moveJob(id, where) {
  await window.mediaScout.reorderDownload(id, where);
  await refreshDownloadQueue();
}

function queuedCard(job, position, count) {
  const card = element("article", "", "history-card queue-card");
  card.draggable = true;
  card.dataset.jobId = job.id;
  card.dataset.position = String(position);
  const details = element("div");
  details.append(
    element("strong", job.title || new URL(job.url).hostname),
    element(
      "small",
      position ? `Queued · ${ordinal(position + 1)} in line` : "Up next",
    ),
  );
  const actions = element("div", "", "history-actions");
  if (position > 0) {
    const next = element("button", "Download next", "quiet-button");
    next.addEventListener("click", () => moveJob(job.id, "top"));
    actions.append(next);
  }
  for (const direction of ["up", "down"]) {
    const button = moveButton(direction);
    button.disabled =
      direction === "up" ? position === 0 : position === count - 1;
    button.addEventListener("click", () => moveJob(job.id, direction));
    actions.append(button);
  }
  card.append(details, actions);
  return card;
}

async function refreshDownloadQueue() {
  const queue = await window.mediaScout.getDownloadQueue();
  const jobs = [...queue.active, ...queue.queued];
  downloadQueueList.replaceChildren();
  queueProgress.clear();
  pauseAllDownloadsButton.hidden = !queue.active.length;
  cancelAllDownloadsButton.hidden = !jobs.length;
  for (const job of queue.active) {
    const card = element("article", "", "history-card");
    const details = element("div");
    details.append(
      element("strong", job.title || new URL(job.url).hostname),
      element("small", "Downloading"),
    );
    queueProgress.set(job.url, details.lastChild);
    card.append(details, element("div", "", "history-actions"));
    downloadQueueList.append(card);
  }
  queue.queued.forEach((job, position) =>
    downloadQueueList.append(queuedCard(job, position, queue.queued.length)),
  );
  for (const [index, job] of jobs.entries()) {
    const cancel = element("button", "Cancel", "quiet-button");
    cancel.addEventListener("click", () =>
      window.mediaScout.cancelDownload(job.url),
    );
    downloadQueueList.children[index]
      .querySelector(".history-actions")
      .append(cancel);
  }
}

// Waiting downloads can be dragged into a new order. The handlers stop the
// events here, so the page does not take the drag for a dropped link.
let draggedJob = null;
downloadQueueList.addEventListener("dragstart", (event) => {
  draggedJob = event.target.closest?.(".queue-card");
  if (!draggedJob) return;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("application/x-media-scout-job", "");
  draggedJob.classList.add("dragging");
});
downloadQueueList.addEventListener("dragend", () => {
  draggedJob?.classList.remove("dragging");
  draggedJob = null;
  for (const card of downloadQueueList.querySelectorAll(".drop-target")) {
    card.classList.remove("drop-target");
  }
});
downloadQueueList.addEventListener("dragover", (event) => {
  if (!draggedJob) return;
  event.preventDefault();
  event.stopPropagation();
  event.dataTransfer.dropEffect = "move";
  const target = event.target.closest(".queue-card");
  for (const card of downloadQueueList.querySelectorAll(".drop-target")) {
    if (card !== target) card.classList.remove("drop-target");
  }
  if (target && target !== draggedJob) target.classList.add("drop-target");
});
downloadQueueList.addEventListener("drop", (event) => {
  if (!draggedJob) return;
  event.preventDefault();
  event.stopPropagation();
  const target = event.target.closest(".queue-card");
  if (target && target !== draggedJob) {
    moveJob(draggedJob.dataset.jobId, Number(target.dataset.position));
  }
});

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

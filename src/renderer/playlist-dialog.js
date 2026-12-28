// The dialog that picks videos out of a playlist.

import { $, plural } from "./dom.js";

const dialog = $("#playlistDialog");
const list = $("#playlistEntries");
const quality = $("#playlistQuality");
const save = $("#playlistSave");
const selectAll = $("#playlistSelectAll");
const checkboxes = () => [...list.querySelectorAll("input")];

function duration(seconds) {
  const total = Math.round(seconds);
  const parts = [Math.floor(total / 60) % 60, total % 60];
  if (total >= 3_600) parts.unshift(Math.floor(total / 3_600));
  return parts
    .map((part, index) => (index ? String(part).padStart(2, "0") : part))
    .join(":");
}

function updateCount() {
  const all = checkboxes();
  const count = all.filter((box) => box.checked).length;
  save.disabled = !count;
  save.textContent = `Save ${plural(count, "video")}`;
  selectAll.checked = count === all.length;
  selectAll.indeterminate = count > 0 && count < all.length;
}

function entryRow({ duration: seconds, title }) {
  const row = document.createElement("label");
  const box = document.createElement("input");
  box.type = "checkbox";
  const name = document.createElement("span");
  name.textContent = title;
  name.title = title;
  const time = document.createElement("small");
  time.textContent = seconds ? duration(seconds) : "";
  row.append(box, name, time);
  return row;
}

// Resolves to what the user picked, or null when they closed the dialog.
export function pickFromPlaylist(playlist, { audioOnly, sizeLimited }) {
  $("#playlistTitle").textContent = playlist.title;
  const total = playlist.entries.length;
  $("#playlistNote").textContent = [
    playlist.truncated
      ? `Showing the first ${total} videos.`
      : `${plural(total, "video")}.`,
    sizeLimited ? "Your maximum file size doesn't apply here." : "",
  ]
    .filter(Boolean)
    .join(" ");
  list.replaceChildren(...playlist.entries.map(entryRow));
  list.scrollTop = 0;
  quality.value = audioOnly ? "audio" : "";
  updateCount();
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener(
      "close",
      () => {
        if (dialog.returnValue !== "save") {
          resolve(null);
          return;
        }
        const boxes = checkboxes();
        resolve({
          audioOnly: quality.value === "audio",
          entries: playlist.entries.filter((_, index) => boxes[index].checked),
          height: Number(quality.value) || 0,
        });
      },
      { once: true },
    );
  });
}

list.addEventListener("change", updateCount);
selectAll.addEventListener("change", () => {
  for (const box of checkboxes()) box.checked = selectAll.checked;
  updateCount();
});
save.addEventListener("click", () => dialog.close("save"));
$("#playlistCancel").addEventListener("click", () => dialog.close(""));

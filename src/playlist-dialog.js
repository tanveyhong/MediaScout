"use strict";

(() => {
  const find = (selector) => document.querySelector(selector);
  const dialog = find("#playlistDialog");
  const list = find("#playlistEntries");
  const quality = find("#playlistQuality");
  const save = find("#playlistSave");
  const selectAll = find("#playlistSelectAll");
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
    save.textContent = `Save ${count} video${count === 1 ? "" : "s"}`;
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
  window.pickFromPlaylist = (playlist, { audioOnly, sizeLimited }) => {
    find("#playlistTitle").textContent = playlist.title;
    const total = playlist.entries.length;
    find("#playlistNote").textContent = [
      playlist.truncated
        ? `Showing the first ${total} videos.`
        : `${total} video${total === 1 ? "" : "s"}.`,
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
            entries: playlist.entries.filter(
              (_, index) => boxes[index].checked,
            ),
            height: Number(quality.value) || 0,
          });
        },
        { once: true },
      );
    });
  };

  list.addEventListener("change", updateCount);
  selectAll.addEventListener("change", () => {
    for (const box of checkboxes()) box.checked = selectAll.checked;
    updateCount();
  });
  save.addEventListener("click", () => dialog.close("save"));
  find("#playlistCancel").addEventListener("click", () => dialog.close(""));
})();

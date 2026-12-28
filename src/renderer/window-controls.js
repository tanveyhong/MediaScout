// The title bar's buttons, since the window has no frame.

import { $, showToast } from "./dom.js";

const pinButton = $("#pinButton");
const maximizeWindowButton = $("#maximizeWindow");

export function updatePinState(pinned) {
  pinButton.classList.toggle("active", pinned);
  pinButton.setAttribute("aria-pressed", String(pinned));
  pinButton.title = pinned
    ? "Stop keeping Media Scout on top"
    : "Keep Media Scout on top";
  pinButton.setAttribute("aria-label", pinButton.title);
}

pinButton.addEventListener("click", async () => {
  const result = await window.mediaScout.toggleAlwaysOnTop();
  if (!result.ok) return;
  updatePinState(result.alwaysOnTop);
  showToast(result.alwaysOnTop ? "Pinned on top" : "Pin disabled");
});

$("#minimizeWindow").addEventListener("click", () =>
  window.mediaScout.minimizeWindow(),
);

maximizeWindowButton.addEventListener("click", async () => {
  const result = await window.mediaScout.toggleMaximizeWindow();
  maximizeWindowButton.classList.toggle("restore", result.maximized);
  maximizeWindowButton.title = result.maximized ? "Restore" : "Maximize";
  maximizeWindowButton.setAttribute("aria-label", maximizeWindowButton.title);
});

$("#closeWindow").addEventListener("click", () =>
  window.mediaScout.closeWindow(),
);

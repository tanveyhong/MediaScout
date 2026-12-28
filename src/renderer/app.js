// The window's entry point. Each module wires up its own part of the page
// when imported; this one loads the app's settings and starts the timers.

import "./views.js";
import "./rights.js";
import "./preview.js";
import "./downloads.js";
import "./library.js";
import { $, showToast } from "./dom.js";
import { refreshConnectionStatus, showConfig } from "./settings-view.js";
import { offerCopiedLink, setShelfLayout, updateCount } from "./shelf.js";
import { state } from "./state.js";
import { updatePinState } from "./window-controls.js";

async function loadConfig() {
  const config = await window.mediaScout.getConfig();
  state.appVersion = config.appVersion;
  state.preferences = config.preferences;
  state.rightsConfirmed = config.downloadRightsConfirmed;
  $("#headerVersion").textContent =
    `v${config.appVersion} · ${config.appChannel === "local" ? "LOCAL DEV" : "INSTALLED"}`;
  updatePinState(config.alwaysOnTop);
  setShelfLayout(config.preferences.shelfLayout);
  showConfig(config);
  if (document.hasFocus()) offerCopiedLink();
}

window.mediaScout.onNotice(({ message }) => showToast(message));

updateCount();
loadConfig();
refreshConnectionStatus();
setInterval(refreshConnectionStatus, 2_000);

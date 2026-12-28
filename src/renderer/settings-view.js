// The settings pages: preferences, the extension, diagnostics and updates.

import { $, element, showToast } from "./dom.js";
import { applyPreferencesToCards, resetCaptureShelf } from "./shelf.js";
import { state } from "./state.js";
import { selectView, whenShown } from "./views.js";

const preferenceInputs = {
  audioOnly: $("#audioOnly"),
  authorizedDomains: $("#authorizedDomains"),
  autoUpdateYtDlp: $("#autoUpdateYtDlp"),
  clipboardMode: $("#clipboardMode"),
  closeBehavior: $("#closeBehavior"),
  concurrentDownloads: $("#concurrentDownloads"),
  filenameTemplate: $("#filenameTemplate"),
  maxHeight: $("#maxHeight"),
  maxFileSizeMb: $("#maxFileSizeMb"),
  nativeNotifications: $("#nativeNotifications"),
  openAtLogin: $("#openAtLogin"),
  pauseOnBattery: $("#pauseOnBattery"),
  preferH264: $("#preferH264"),
  speedLimitKbps: $("#speedLimitKbps"),
  theme: $("#theme"),
};
const TEXT_PREFERENCES = [
  "authorizedDomains",
  "clipboardMode",
  "closeBehavior",
  "filenameTemplate",
  "theme",
];
const connectionStatus = $("#connectionStatus");
const connectionStatusText = $("#connectionStatusText");
const companionHealth = $("#companionHealth");
const downloadDirectoryElement = $("#downloadDirectory");
const diagnosticsContent = $("#diagnosticsContent");
const updateYtDlpButton = $("#updateYtDlp");
const downloadUpdateButton = $("#downloadUpdate");
const installUpdateButton = $("#installUpdate");
const updateStatusElement = $("#updateStatus");
const updateButton = $("#updateButton");
let updateRequested = false;
let updateVersion = "";

function compareVersions(left, right) {
  const leftParts = left.split(".").map(Number);
  const rightParts = right.split(".").map(Number);
  for (
    let index = 0;
    index < Math.max(leftParts.length, rightParts.length);
    index++
  ) {
    const difference = (leftParts[index] || 0) - (rightParts[index] || 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

function showDownloadDirectory(directory) {
  downloadDirectoryElement.textContent = directory;
  downloadDirectoryElement.title = directory;
}

// Fills the settings pages in from the app's configuration.
export function showConfig(config) {
  $("#appVersion").textContent = `Version ${config.appVersion}`;
  $("#extensionPath").textContent = config.extensionPath;
  const guidePath = $("#guideExtensionPath");
  guidePath.textContent = config.extensionPath;
  guidePath.title = config.extensionPath;
  showDownloadDirectory(config.downloadDirectory);
  for (const [key, input] of Object.entries(preferenceInputs)) {
    if (input.type === "checkbox") {
      input.checked = Boolean(config.preferences[key]);
    } else {
      input.value = String(config.preferences[key] ?? 0);
    }
  }
}

export async function refreshConnectionStatus() {
  const status = await window.mediaScout.getExtensionStatus();
  const message = status.extensionOutdated
    ? "Extension out of date"
    : status.connected
      ? "Extension connected"
      : status.bridgeOnline
        ? "Extension off"
        : "Extension bridge offline";
  const detail = status.connected
    ? `Companion connected · ${status.appChannel === "local" ? "Local dev" : "Installed"}${status.manifestVersion ? ` · v${status.manifestVersion}` : ""}`
    : status.bridgeOnline
      ? "The browser extension is optional: pasted links work without it. With it, videos you play are added automatically."
      : "Media Scout could not open its local port for the browser extension.";
  connectionStatus.classList.toggle("connected", status.connected);
  connectionStatus.classList.toggle("outdated", status.extensionOutdated);
  connectionStatusText.textContent = message;
  const howToUpdate =
    `Your browser is running ${status.extensionVersion ? `v${status.extensionVersion}` : "an older version"} ` +
    `of the extension, and this app comes with v${status.manifestVersion}. Open your browser's ` +
    "extensions page and click Reload on Media Scout Companion. If this stays, load it again " +
    "from the folder below.";
  companionHealth.textContent = !status.extensionAvailable
    ? "The packaged companion is missing. Reinstall Media Scout."
    : status.extensionOutdated
      ? howToUpdate
      : detail;
  connectionStatus.title = status.extensionOutdated ? howToUpdate : detail;
}

function recoveryRow(file) {
  const row = element("div", "", "diagnostic-row");
  row.append(
    element("strong", "Incomplete download"),
    element(
      "span",
      `${file.name} · ${new Date(file.modifiedAt).toLocaleString()}`,
    ),
  );
  const remove = element("button", "Remove incomplete file", "quiet-button");
  remove.addEventListener("click", async () => {
    await window.mediaScout.removeRecoverableFile(file.path);
    await refreshDiagnostics();
  });
  const retry = element("button", "Retry source", "primary-button");
  retry.disabled = !file.pageUrl && !file.sourceUrl;
  retry.addEventListener("click", async () => {
    const result = await window.mediaScout.retryRecoverableFile(file.path);
    if (result.ok) await selectView("browser");
    else showToast(result.message || "Recovery failed.");
  });
  row.append(retry, remove);
  return row;
}

async function refreshDiagnostics() {
  const report = await window.mediaScout.getDiagnostics();
  const rows = Object.entries(report).map(([key, value]) => {
    const row = element("div", "", "diagnostic-row");
    row.append(element("strong", key), element("span", String(value)));
    return row;
  });
  const recoveryFiles = await window.mediaScout.getRecoverableFiles();
  diagnosticsContent.replaceChildren(
    ...rows,
    ...recoveryFiles.map(recoveryRow),
  );
}

function showUpdateButton(status) {
  if (status.version) updateVersion = status.version;
  if (status.state === "available") {
    updateButton.textContent = `Update to v${updateVersion}`;
    updateButton.disabled = false;
    updateButton.hidden = false;
  } else if (status.state === "downloading") {
    updateButton.textContent = `Updating… ${status.percent}%`;
    updateButton.disabled = true;
    updateButton.hidden = false;
  } else if (status.state === "ready") {
    updateButton.textContent = "Restart to update";
    updateButton.disabled = false;
    updateButton.hidden = false;
    // One click was enough if it was made here.
    if (updateRequested) window.mediaScout.installUpdate();
    updateRequested = false;
  } else if (status.state === "error" && updateRequested) {
    updateRequested = false;
    updateButton.textContent = "Retry update";
    updateButton.disabled = false;
    showToast("The update could not be downloaded.");
  } else if (status.state === "current") {
    updateButton.hidden = true;
  }
}

function updateStatusMessage(status) {
  const latestVersion = status.version ? `v${status.version}` : "";
  const messages = {
    checking: "Checking GitHub Releases for updates…",
    available: `Update ${latestVersion} is available.`,
    current:
      status.version && state.appVersion
        ? compareVersions(status.version, state.appVersion) < 0
          ? `Latest published release is ${latestVersion}; installed version is v${state.appVersion}.`
          : `You're up to date (${latestVersion}).`
        : "No newer release is available.",
    downloading: `Downloading update: ${status.percent}%`,
    ready: `Update ${latestVersion} is ready. Restart to install.`,
    error:
      status.message ||
      "Update check failed. See the diagnostic log for details.",
  };
  return messages[status.state] || `Update status: ${status.state}`;
}

whenShown("diagnostics", refreshDiagnostics);

for (const [key, input] of Object.entries(preferenceInputs)) {
  input.addEventListener("change", async () => {
    const value =
      input.type === "checkbox"
        ? input.checked
        : TEXT_PREFERENCES.includes(key)
          ? input.value
          : Number(input.value);
    const result = await window.mediaScout.updatePreferences({ [key]: value });
    state.preferences = result.preferences;
    applyPreferencesToCards();
    showToast("Preference saved.");
  });
}

connectionStatus.addEventListener("click", () => selectView("setup"));
$("#returnToCapture").addEventListener("click", () => selectView("browser"));

$("#resetPairing").addEventListener("click", async () => {
  await window.mediaScout.resetPairing();
  showToast("Browsers disconnected. Click Connect in the extension.");
  await refreshConnectionStatus();
});

$("#copyExtensionPath").addEventListener("click", async () => {
  await window.mediaScout.copyExtensionPath();
  showToast("Extension folder path copied.");
});

$("#showExtensionFolder").addEventListener("click", async () => {
  const result = await window.mediaScout.showExtensionFolder();
  if (!result.ok) showToast(result.message);
});

$("#browseDownloadDirectory").addEventListener("click", async () => {
  const result = await window.mediaScout.chooseDownloadDirectory();
  if (!result.ok) return;
  showDownloadDirectory(result.downloadDirectory);
  showToast("Download location updated.");
});

$("#exportDiagnostics").addEventListener("click", async () => {
  const result = await window.mediaScout.exportDiagnostics();
  if (result.ok) showToast("Diagnostic report exported.");
});

$("#clearPrivateData").addEventListener("click", async () => {
  await window.mediaScout.clearPrivateData();
  resetCaptureShelf();
  showToast("Local private data cleared.");
});

$("#checkForUpdates").addEventListener("click", async () => {
  const result = await window.mediaScout.checkForUpdates();
  if (!result.ok) showToast(result.message);
});

updateYtDlpButton.addEventListener("click", async () => {
  updateYtDlpButton.disabled = true;
  showToast("Checking for a newer video extractor…");
  const result = await window.mediaScout.updateYtDlp();
  updateYtDlpButton.disabled = false;
  showToast(
    !result.ok
      ? "The video extractor could not be updated."
      : result.updated
        ? `Video extractor updated to ${result.version}.`
        : `Video extractor ${result.version} is up to date.`,
  );
  await refreshDiagnostics();
});

downloadUpdateButton.addEventListener("click", () =>
  window.mediaScout.downloadUpdate(),
);
installUpdateButton.addEventListener("click", () =>
  window.mediaScout.installUpdate(),
);

updateButton.addEventListener("click", async () => {
  if (updateButton.textContent === "Restart to update") {
    await window.mediaScout.installUpdate();
    return;
  }
  updateRequested = true;
  updateButton.disabled = true;
  updateButton.textContent = "Updating…";
  await window.mediaScout.downloadUpdate().catch(() => {});
});

window.mediaScout.onUpdateStatus((status) => {
  showUpdateButton(status);
  updateStatusElement.textContent = updateStatusMessage(status);
  downloadUpdateButton.hidden = status.state !== "available";
  installUpdateButton.hidden = status.state !== "ready";
});

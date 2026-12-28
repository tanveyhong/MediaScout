"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_PREFERENCES = Object.freeze({
  audioOnly: false,
  authorizedDomains: "",
  autoUpdateYtDlp: true,
  // "fill" puts a copied link in the link bar when the window comes forward,
  // "watch" collects every link copied while the app runs, "off" does neither.
  clipboardMode: "fill",
  closeBehavior: "quit",
  concurrentDownloads: 2,
  filenameTemplate: "{title}",
  maxHeight: 0,
  maxFileSizeMb: 0,
  nativeNotifications: true,
  openAtLogin: false,
  pauseOnBattery: false,
  preferH264: true,
  shelfLayout: "grid",
  speedLimitKbps: 0,
  theme: "system",
});

// Before 0.7.14 the clipboard had a single on/off switch for watching it.
function migratedPreferences(saved) {
  const { clipboardMonitoring, ...preferences } = saved || {};
  if (clipboardMonitoring === true && !preferences.clipboardMode) {
    preferences.clipboardMode = "watch";
  }
  return preferences;
}

const newPairingCode = () => crypto.randomInt(100_000, 1_000_000).toString();

// What the app keeps in settings.json. The pairing code and the extension's
// keys are encrypted with the OS account's key when that is available.
class Settings {
  constructor({ defaultDirectory, file, safeStorage }) {
    this.file = file;
    this.safeStorage = safeStorage;
    this.alwaysOnTop = false;
    this.companionTokens = new Set();
    this.downloadDirectory = defaultDirectory;
    this.pairingCode = "";
    this.preferences = { ...DEFAULT_PREFERENCES };
    // Asked again in every session, so never saved.
    this.rightsConfirmed = false;
  }

  load() {
    let saved = {};
    try {
      saved = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (
        typeof saved.downloadDirectory === "string" &&
        fs.existsSync(saved.downloadDirectory)
      ) {
        this.downloadDirectory = saved.downloadDirectory;
      }
      this.alwaysOnTop = saved.alwaysOnTop === true;
      this.preferences = {
        ...this.preferences,
        ...migratedPreferences(saved.preferences),
      };
    } catch {
      // First launch or an unreadable file keeps the defaults.
    }
    const code = this.decrypt(saved.encryptedPairingCode);
    if (/^\d{6}$/.test(code || "")) this.pairingCode = code;
    try {
      const tokens = JSON.parse(
        this.decrypt(saved.encryptedCompanionTokens) || "[]",
      );
      for (const token of tokens) this.companionTokens.add(token);
    } catch {
      // Unreadable keys only mean the extension asks to connect again.
    }
    this.pairingCode ||= newPairingCode();
    this.save();
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(
      this.file,
      JSON.stringify(
        {
          alwaysOnTop: this.alwaysOnTop,
          downloadDirectory: this.downloadDirectory,
          downloadRightsConfirmed: false,
          encryptedCompanionTokens: this.encrypt(
            JSON.stringify([...this.companionTokens].slice(-10)),
          ),
          encryptedPairingCode: this.encrypt(this.pairingCode),
          preferences: this.preferences,
        },
        null,
        2,
      ),
      "utf8",
    );
  }

  // Only the preferences the app knows are kept.
  updatePreferences(changes) {
    this.preferences = {
      ...this.preferences,
      ...Object.fromEntries(
        Object.entries(changes || {}).filter(([key]) =>
          Object.hasOwn(DEFAULT_PREFERENCES, key),
        ),
      ),
    };
    this.save();
    return this.preferences;
  }

  // Disconnects every browser: they have to ask to connect again.
  resetPairing() {
    this.pairingCode = newPairingCode();
    this.companionTokens.clear();
    this.save();
  }

  // Forgets the preferences and browsers, and the file that held them.
  clear() {
    this.preferences = { ...DEFAULT_PREFERENCES };
    this.companionTokens.clear();
    fs.rmSync(this.file, { force: true });
  }

  encrypt(text) {
    return this.safeStorage.isEncryptionAvailable()
      ? this.safeStorage.encryptString(text).toString("base64")
      : "";
  }

  // Empty for anything this OS account cannot read, such as another's.
  decrypt(value) {
    if (
      typeof value !== "string" ||
      !this.safeStorage.isEncryptionAvailable()
    ) {
      return "";
    }
    try {
      return this.safeStorage.decryptString(Buffer.from(value, "base64"));
    } catch {
      return "";
    }
  }
}

module.exports = { DEFAULT_PREFERENCES, Settings };

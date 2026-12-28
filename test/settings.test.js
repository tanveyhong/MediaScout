"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { DEFAULT_PREFERENCES, Settings } = require("../src/settings");

// Reverses the text, which is enough to tell encrypted from plain.
const fakeSafeStorage = (available = true) => ({
  decryptString: (buffer) => [...buffer.toString("utf8")].reverse().join(""),
  encryptString: (text) => Buffer.from([...text].reverse().join(""), "utf8"),
  isEncryptionAvailable: () => available,
});

function setup(t, safeStorage = fakeSafeStorage()) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ms-settings-"));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  const file = path.join(directory, "profile", "settings.json");
  const create = () =>
    new Settings({ defaultDirectory: directory, file, safeStorage });
  return { create, directory, file };
}

test("starts from the defaults, with a new pairing code", (t) => {
  const { create, directory, file } = setup(t);
  const settings = create();
  settings.load();
  assert.deepEqual(settings.preferences, DEFAULT_PREFERENCES);
  assert.equal(settings.downloadDirectory, directory);
  assert.match(settings.pairingCode, /^\d{6}$/);
  assert.ok(fs.existsSync(file));
});

test("keeps settings, encrypting the pairing code and the browsers' keys", (t) => {
  const { create, directory, file } = setup(t);
  const first = create();
  first.load();
  first.alwaysOnTop = true;
  first.companionTokens.add("browser-key");
  first.updatePreferences({ maxHeight: 720, unknown: "dropped" });
  const saved = fs.readFileSync(file, "utf8");
  assert.doesNotMatch(saved, /browser-key/);
  assert.doesNotMatch(saved, new RegExp(first.pairingCode));
  assert.doesNotMatch(saved, /unknown/);

  const second = create();
  second.load();
  assert.equal(second.alwaysOnTop, true);
  assert.equal(second.downloadDirectory, directory);
  assert.equal(second.pairingCode, first.pairingCode);
  assert.deepEqual([...second.companionTokens], ["browser-key"]);
  assert.equal(second.preferences.maxHeight, 720);
});

test("turns the old clipboard switch into the clipboard mode", (t) => {
  const { create, file } = setup(t);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({ preferences: { clipboardMonitoring: true } }),
  );
  const watching = create();
  watching.load();
  assert.equal(watching.preferences.clipboardMode, "watch");
  assert.equal("clipboardMonitoring" in watching.preferences, false);

  fs.writeFileSync(
    file,
    JSON.stringify({ preferences: { clipboardMonitoring: false } }),
  );
  const notWatching = create();
  notWatching.load();
  assert.equal(notWatching.preferences.clipboardMode, "fill");
});

test("never keeps the rights confirmation between sessions", (t) => {
  const { create } = setup(t);
  const first = create();
  first.load();
  first.rightsConfirmed = true;
  first.save();
  const second = create();
  second.load();
  assert.equal(second.rightsConfirmed, false);
});

test("forgets a download folder that no longer exists", (t) => {
  const { create, directory, file } = setup(t);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({ downloadDirectory: path.join(directory, "gone") }),
  );
  const settings = create();
  settings.load();
  assert.equal(settings.downloadDirectory, directory);
});

test("makes a new pairing code when the saved one cannot be read", (t) => {
  const { create, file } = setup(t);
  const first = create();
  first.load();
  const unreadable = setup(t, fakeSafeStorage(false));
  fs.mkdirSync(path.dirname(unreadable.file), { recursive: true });
  fs.copyFileSync(file, unreadable.file);
  const second = unreadable.create();
  second.load();
  assert.match(second.pairingCode, /^\d{6}$/);
  assert.equal(second.companionTokens.size, 0);
});

test("resetting the pairing disconnects every browser", (t) => {
  const { create } = setup(t);
  const settings = create();
  settings.load();
  const code = settings.pairingCode;
  settings.companionTokens.add("browser-key");
  settings.resetPairing();
  assert.equal(settings.companionTokens.size, 0);
  assert.match(settings.pairingCode, /^\d{6}$/);
  // One in 900,000 that it repeats.
  if (settings.pairingCode === code) settings.resetPairing();
  assert.notEqual(settings.pairingCode, code);
});

test("clearing forgets the preferences, the browsers and the file", (t) => {
  const { create, file } = setup(t);
  const settings = create();
  settings.load();
  settings.updatePreferences({ maxHeight: 480 });
  settings.companionTokens.add("browser-key");
  settings.clear();
  assert.deepEqual(settings.preferences, DEFAULT_PREFERENCES);
  assert.equal(settings.companionTokens.size, 0);
  assert.equal(fs.existsSync(file), false);
});

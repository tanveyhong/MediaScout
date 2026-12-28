"use strict";

const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test, expect, _electron: electron } = require("@playwright/test");

test("launches and preserves companion pairing across a restart", async () => {
  const userData = fs.mkdtempSync(
    path.join(os.tmpdir(), "media-scout-e2e-user-"),
  );
  let firstApp;
  let secondApp;
  try {
    firstApp = await electron.launch({
      args: [".", `--user-data-dir=${userData}`],
    });
    const firstWindow = await firstApp.firstWindow();
    await expect(firstWindow).toHaveTitle("Media Scout");
    const firstCode = await firstWindow.evaluate(() =>
      window.mediaScout.getConfig().then((config) => config.pairingCode),
    );
    expect(firstCode).toMatch(/^\d{6}$/);
    await firstApp.close();
    firstApp = null;

    secondApp = await electron.launch({
      args: [".", `--user-data-dir=${userData}`],
    });
    const secondWindow = await secondApp.firstWindow();
    const secondCode = await secondWindow.evaluate(() =>
      window.mediaScout.getConfig().then((config) => config.pairingCode),
    );
    expect(secondCode).toBe(firstCode);
  } finally {
    await firstApp?.close();
    await secondApp?.close();
    fs.rmSync(userData, { force: true, recursive: true });
  }
});

test("uses its own profile, and opens only one copy of the app", async () => {
  const userData = fs.mkdtempSync(
    path.join(os.tmpdir(), "media-scout-e2e-user-"),
  );
  const options = { args: [".", `--user-data-dir=${userData}`] };
  const app = await electron.launch(options);
  try {
    await app.firstWindow();
    expect(await app.evaluate((e) => e.app.getPath("userData"))).toBe(userData);
    const queuePath = path.join(userData, "download-queue.json");
    fs.writeFileSync(queuePath, "[]");
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].hide(),
    );

    const secondCopy = spawn(require("electron"), options.args, {
      cwd: path.resolve(__dirname, ".."),
    });
    const [exitCode] = await once(secondCopy, "exit");
    expect(exitCode).toBe(0);
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].isVisible(),
        ),
      )
      .toBe(true);
    // Only the first copy may touch the saved queue.
    expect(fs.readFileSync(queuePath, "utf8")).toBe("[]");
  } finally {
    await app.close();
    fs.rmSync(userData, { force: true, recursive: true });
  }
});

test("explains a failed download, and saves it on another try", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "media-scout-e2e-"));
  const userData = path.join(directory, "user");
  const downloads = path.join(directory, "downloads");
  fs.mkdirSync(userData);
  fs.mkdirSync(downloads);
  fs.writeFileSync(
    path.join(userData, "settings.json"),
    JSON.stringify({
      downloadDirectory: downloads,
      preferences: { nativeNotifications: false },
    }),
  );
  let refuse = true;
  const server = http.createServer((request, response) => {
    if (refuse && request.method === "GET") response.writeHead(403).end();
    else {
      response.writeHead(200, { "Content-Type": "video/mp4" });
      response.end(request.method === "HEAD" ? "" : "media");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const app = await electron.launch({
    args: [".", `--user-data-dir=${userData}`],
  });
  try {
    const window = await app.firstWindow();
    const url = `http://127.0.0.1:${server.address().port}/clip.mp4`;
    // Set once the page is ready.
    await expect(window.locator("#headerVersion")).toContainText("LOCAL DEV");
    // Dropping a link captures it, and does not replace the app's page.
    await window.evaluate((link) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData("text/uri-list", link);
      document.body.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer,
        }),
      );
    }, url);
    const card = window.locator(".media-card");
    await expect(card).toHaveCount(1);
    await card.locator(".download-button").click();
    await window.locator("#confirmRightsButton").click();
    await expect(card.locator(".download-status-label")).toContainText(
      "The link expired",
    );
    refuse = false;
    await card.getByRole("button", { name: "Try again" }).click();
    await expect(card.locator(".download-label")).toHaveText("Saved");
    expect(fs.readFileSync(path.join(downloads, "clip.mp4"), "utf8")).toBe(
      "media",
    );
  } finally {
    await app.close();
    server.close();
    fs.rmSync(directory, { force: true, recursive: true });
  }
});

test("offers copied links in the link bar, and adds them with Ctrl+V", async () => {
  const userData = fs.mkdtempSync(
    path.join(os.tmpdir(), "media-scout-e2e-user-"),
  );
  const server = http.createServer((request, response) => {
    response.writeHead(200, { "Content-Type": "video/mp4" });
    response.end(request.method === "HEAD" ? "" : "media");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const app = await electron.launch({
    args: [".", `--user-data-dir=${userData}`],
  });
  const copy = (text) =>
    app.evaluate(({ clipboard }, value) => clipboard.writeText(value), text);
  // The test borrows the clipboard of whoever runs it.
  const saved = await app.evaluate(({ clipboard }) => clipboard.readText());
  try {
    const window = await app.firstWindow();
    await expect(window.locator("#headerVersion")).toContainText("LOCAL DEV");
    const bar = window.locator("#batchUrls");
    const comeBack = () =>
      window.evaluate(() => window.dispatchEvent(new Event("focus")));

    // A share message gives just its link, and only once.
    const video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    await copy(`Look at this ${video} so good`);
    await comeBack();
    await expect(bar).toHaveValue(video);
    await bar.fill("");
    await comeBack();
    await window.waitForTimeout(300);
    await expect(bar).toHaveValue("");

    // Links of other sites wait for the paste button.
    await copy("https://example.com/article");
    await comeBack();
    await window.waitForTimeout(300);
    await expect(bar).toHaveValue("");
    await window.locator("#pasteClipboard").click();
    await expect(bar).toHaveValue("https://example.com/article");

    // Ctrl+V outside a text field adds them straight away.
    await bar.fill("");
    await copy(`http://127.0.0.1:${server.address().port}/clip.mp4`);
    await window.evaluate(() => document.activeElement?.blur());
    await window.keyboard.press("Control+V");
    await expect(window.locator(".media-card")).toHaveCount(1);
  } finally {
    await app
      .evaluate(({ clipboard }, value) => clipboard.writeText(value), saved)
      .catch(() => {});
    await app.close();
    server.close();
    fs.rmSync(userData, { force: true, recursive: true });
  }
});

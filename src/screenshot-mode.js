"use strict";

const fs = require("node:fs");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function sampleMedia(url, pageHost, size) {
  return {
    allowed: true,
    detectedAt: new Date().toISOString(),
    extension: ".mp4",
    hostname: new URL(url).hostname,
    mime: "video/mp4",
    pageHost,
    size,
    url,
  };
}

// Development aid: with MEDIA_SCOUT_CAPTURE_PATH set, fills the window with
// sample media, saves a screenshot of it there and quits.
function takeScreenshotIfAsked({ addMedia, quit, resolvePage, webContents }) {
  const {
    MEDIA_SCOUT_CAPTURE_LIST: list,
    MEDIA_SCOUT_CAPTURE_PATH: outputPath,
    MEDIA_SCOUT_CAPTURE_PREVIEW: preview,
    MEDIA_SCOUT_CAPTURE_RIGHTS: rights,
    MEDIA_SCOUT_CAPTURE_VIEW: view,
    MEDIA_SCOUT_START_URL: startUrl,
  } = process.env;
  if (!outputPath) return;
  const run = (code) => webContents.executeJavaScript(code);
  webContents.once("did-finish-load", async () => {
    await wait(startUrl ? 9_000 : 1_600);
    if (startUrl) {
      await resolvePage(startUrl);
    } else {
      addMedia(
        sampleMedia(
          "https://archive.org/download/ElephantsDream/ed_1024_512kb.mp4",
          "archive.org",
          47_382_528,
        ),
      );
    }
    if (list === "yes") {
      for (let index = 1; index <= 12; index += 1) {
        addMedia(
          sampleMedia(
            `http://127.0.0.1/local-video-${index}.mp4`,
            "Local layout test",
            index * 1_048_576,
          ),
        );
      }
    }
    await wait(500);
    if (preview !== "no") {
      await run("document.querySelector('.preview-button')?.click()");
    }
    if (view) {
      await run(
        `document.querySelector('[data-view=' + ${JSON.stringify(view)} + ']')?.click()`,
      );
    }
    if (rights === "yes") {
      await run("document.querySelector('#rightsDialog')?.showModal()");
    }
    await wait(850);
    fs.writeFileSync(outputPath, (await webContents.capturePage()).toPNG());
    quit();
  });
}

module.exports = { takeScreenshotIfAsked };

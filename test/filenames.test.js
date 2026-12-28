"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { downloadFilename } = require("../src/filenames");

test("fills in the template and removes characters Windows rejects", () => {
  assert.equal(
    downloadFilename({
      extension: ".mp4",
      pageUrl: "https://www.youtube.com/watch?v=1",
      template: "{platform} - {title}",
      title: 'What? "A/B"\n<test>',
    }),
    "youtube - What A B test.mp4",
  );
  assert.equal(
    downloadFilename({ extension: ".mp3", title: "???" }),
    "Media Scout media.mp3",
  );
});

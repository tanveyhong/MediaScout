"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Every download is written to `<name>.<uuid>.working[.<ext>]` first. yt-dlp
// adds its own files next to that one, such as `.working.f137.mp4.part`.
const WORKING_FILE =
  /\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.working(?:\.|$)/i;

function isWorkingFile(name) {
  return WORKING_FILE.test(name);
}

// Returns false if something is still holding one of the files open.
function removeWorkingFilesNow(temporaryPath) {
  const directory = path.dirname(temporaryPath);
  const name = path.basename(temporaryPath);
  const match = name.match(WORKING_FILE);
  if (!match) return true;
  const stem = name.slice(0, match.index) + match[0].replace(/\.$/, "");
  let entries;
  try {
    entries = fs.readdirSync(directory);
  } catch {
    return true;
  }
  let removedAll = true;
  for (const entry of entries) {
    if (entry !== stem && !entry.startsWith(`${stem}.`)) continue;
    try {
      fs.rmSync(path.join(directory, entry), { force: true });
    } catch {
      removedAll = false;
    }
  }
  return removedAll;
}

// Windows can keep a stopped process's files locked for a moment.
async function removeWorkingFiles(
  temporaryPath,
  { attempts = 10, delayMs = 200 } = {},
) {
  for (let attempt = 1; !removeWorkingFilesNow(temporaryPath); attempt += 1) {
    if (attempt >= attempts) return false;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return true;
}

module.exports = { isWorkingFile, removeWorkingFiles, removeWorkingFilesNow };

"use strict";

const { execFile, execFileSync } = require("node:child_process");

const treeArguments = (children) => [
  ...children.flatMap((child) => ["/pid", String(child.pid)]),
  "/t",
  "/f",
];

// yt-dlp runs as a parent and child process, so Windows needs the whole tree
// stopped or the download carries on after Cancel.
function cancelChild(child) {
  child.cancelled = true;
  if (process.platform !== "win32" || !child.pid) {
    child.kill();
    return;
  }
  execFile(
    "taskkill",
    treeArguments([child]),
    { windowsHide: true },
    (error) => {
      if (error) child.kill();
    },
  );
}

// For quitting: taskkill has to finish before the app exits, because Windows
// ends the app's own child processes with it.
function cancelChildrenNow(children) {
  const running = [...children].filter((child) => child.pid);
  for (const child of running) child.cancelled = true;
  if (process.platform === "win32" && running.length) {
    try {
      execFileSync("taskkill", treeArguments(running), {
        stdio: "ignore",
        timeout: 5_000,
        windowsHide: true,
      });
    } catch {
      // Fails if any of them had already ended; the rest are still stopped.
    }
  }
  for (const child of running) child.kill();
}

module.exports = { cancelChild, cancelChildrenNow };

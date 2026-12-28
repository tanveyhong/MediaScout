"use strict";

const { execFile, execFileSync, spawn } = require("node:child_process");
const path = require("node:path");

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

// The processes the app has running.
class ChildProcesses {
  constructor(onFailure) {
    this.active = new Set();
    this.closing = false;
    this.onFailure = onFailure;
  }

  spawn(command, args, options) {
    const child = spawn(command, args, options);
    // A child stalls once a pipe that nobody reads fills up.
    child.stdout?.resume();
    child.stderr?.resume();
    this.active.add(child);
    child.once("close", (code) => {
      this.active.delete(child);
      if (code && !this.closing && !child.cancelled) {
        this.onFailure({ command: path.basename(command), exitCode: code });
      }
    });
    return child;
  }

  // Returns the children it stopped.
  cancelAllNow() {
    this.closing = true;
    const stopped = [...this.active];
    cancelChildrenNow(stopped);
    return stopped;
  }
}

module.exports = { cancelChild, cancelChildrenNow, ChildProcesses };

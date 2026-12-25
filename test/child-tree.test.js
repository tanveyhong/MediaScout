"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const test = require("node:test");
const { cancelChildrenNow } = require("../src/child-tree");

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test(
  "stops a child's own children before returning",
  { skip: process.platform !== "win32" },
  async () => {
    const parent = spawn(
      process.execPath,
      [
        "-e",
        `const child = require("node:child_process").spawn(
           process.execPath, ["-e", "setTimeout(() => {}, 20000)"]);
         console.log(child.pid);
         setTimeout(() => {}, 20000);`,
      ],
      { windowsHide: true },
    );
    const [output] = await once(parent.stdout, "data");
    const grandchild = Number(output.toString());
    assert.equal(isRunning(grandchild), true);
    cancelChildrenNow(new Set([parent]));
    assert.equal(parent.cancelled, true);
    if (parent.exitCode === null && parent.signalCode === null) {
      await once(parent, "exit");
    }
    assert.equal(isRunning(grandchild), false);
  },
);

"use strict";

// Calls onLine for each complete line, however the stream splits them up.
function eachLine(stream, onLine) {
  let pending = "";
  stream?.setEncoding("utf8");
  stream?.on("data", (chunk) => {
    const lines = (pending + chunk).split(/\r?\n|\r/);
    pending = lines.pop();
    for (const line of lines) onLine(line);
  });
}

module.exports = { eachLine };

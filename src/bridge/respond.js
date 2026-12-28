"use strict";

// Only the browser extension may talk to the bridge, never a web page.
const ALLOWED_EXTENSION_ORIGINS =
  /^(chrome-extension|moz-extension):\/\/[a-z0-9-]+$/i;

function isAllowedOrigin(origin) {
  return ALLOWED_EXTENSION_ORIGINS.test(String(origin || ""));
}

// A JSON answer, readable by the extension when it is the one asking.
function json(response, status, body, origin = "") {
  const headers = {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
  };
  if (isAllowedOrigin(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers.Vary = "Origin";
  }
  response.writeHead(status, headers);
  response.end(JSON.stringify(body));
}

module.exports = { ALLOWED_EXTENSION_ORIGINS, isAllowedOrigin, json };

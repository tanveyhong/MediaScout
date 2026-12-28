"use strict";

// The local HTTP server the browser extension talks to, on 127.0.0.1 only.
// The extension pairs with it, picks up commands, and reports the pages that
// play media; the bridge also serves the local links media is read through.

const http = require("node:http");
const { MediaProxies } = require("./bridge/media-proxy");
const { Pairing } = require("./bridge/pairing");
const { probeMedia } = require("./bridge/probe");
const { createCaptureResolver } = require("./bridge/resolve");
const {
  ALLOWED_EXTENSION_ORIGINS,
  isAllowedOrigin,
  json,
} = require("./bridge/respond");
const { resolvePublicPage } = require("./page-resolver");
const { normalizeDomainList } = require("./provider-registry");
const { compareVersions } = require("./versions");

const DEFAULT_BRIDGE_PORT = 48_731;
const MAX_CAPTURE_PAYLOAD = 1024 * 1024;
const MAX_COMMANDS = 30;
// Extensions check in at least every 30 seconds.
const EXTENSION_SEEN_MS = 60_000;

const EXTENSION_REQUIRED = {
  ok: false,
  message: "Extension origin required.",
};

// The request body as text, or null once it is larger than `limit`.
function readBody(request, limit) {
  return new Promise((resolve, reject) => {
    let raw = "";
    let tooLarge = false;
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      if (tooLarge) return;
      raw += chunk;
      if (raw.length > limit) {
        raw = "";
        tooLarge = true;
      }
    });
    request.on("end", () => resolve(tooLarge ? null : raw));
    request.on("error", reject);
  });
}

function startCaptureBridge(
  onCapture,
  port = DEFAULT_BRIDGE_PORT,
  getResolverOptions = () => ({}),
  bridgeOptions = {},
) {
  const commands = [];
  // When each paired extension last checked in, and its version.
  const extensions = new Map();
  // Each extension is asked once to reload into a newer version, so one
  // loaded from an old folder is not asked over and over.
  const reloadsAsked = new Set();
  const sockets = new Set();
  let server;
  const proxies = new MediaProxies({
    baseUrl: () => `http://127.0.0.1:${server.address().port}`,
    log: bridgeOptions.log,
    ttlMs: bridgeOptions.proxyTtlMs,
  });
  const pairing = new Pairing({
    approvePairing: bridgeOptions.approvePairing,
    code: bridgeOptions.pairingCode || "",
    onTokensChanged: bridgeOptions.onTokensChanged,
    requestTtlMs: bridgeOptions.pairRequestTtlMs,
    tokens: bridgeOptions.tokens,
  });
  const resolveCapture = createCaptureResolver({
    getResolverOptions,
    log: bridgeOptions.log,
    onCapture,
    probeMedia: bridgeOptions.probeMedia || probeMedia,
    proxies,
    resolvePublicPage: bridgeOptions.resolvePublicPage || resolvePublicPage,
  });

  // The extension's requests, by method and path.
  // Asks an extension older than the one that comes with the app to reload,
  // which loads the new files when it runs from the app's folder.
  function reloadCommand(key, version) {
    const latest = bridgeOptions.extensionVersion?.() || "";
    if (!latest || compareVersions(version || "0", latest) >= 0) return [];
    const asked = `${key}@${latest}`;
    if (reloadsAsked.has(asked)) return [];
    reloadsAsked.add(asked);
    return [{ createdAt: Date.now(), type: "reload", version: latest }];
  }

  const routes = {
    "GET /status": (request, response, origin) =>
      json(
        response,
        200,
        {
          ok: true,
          paired: pairing.authorized(origin, request),
          pairingRequired: pairing.codeRequired,
          service: "Media Scout capture bridge",
          appChannel: bridgeOptions.appChannel || "installed",
          appVersion: bridgeOptions.appVersion || "",
        },
        origin,
      ),

    "POST /pair": (request, response, origin) => {
      if (!pairing.authorized(origin, request)) {
        json(
          response,
          403,
          { ok: false, message: "Pairing code is incorrect." },
          origin,
        );
        return;
      }
      json(response, 200, { ok: true, paired: true }, origin);
    },

    "POST /pair-request": (_request, response, origin) => {
      if (!isAllowedOrigin(origin) || !pairing.canAskToConnect) {
        json(response, 403, EXTENSION_REQUIRED);
        return;
      }
      if (pairing.requestPending) {
        json(
          response,
          429,
          { ok: false, message: "Answer the request already open in the app." },
          origin,
        );
        return;
      }
      const { id, number } = pairing.startRequest();
      json(response, 202, { ok: true, number, requestId: id }, origin);
    },

    "GET /commands": (request, response, origin) => {
      if (!pairing.authorized(origin, request)) {
        json(response, 403, EXTENSION_REQUIRED);
        return;
      }
      const key = request.headers["x-media-scout-pairing"] || origin;
      const version = String(request.headers["x-media-scout-version"] || "");
      extensions.set(key, { seenAt: Date.now(), version });
      json(
        response,
        200,
        {
          // Lets the extension report pages here that have no media playing.
          authorizedDomains: normalizeDomainList(
            bridgeOptions.getAuthorizedDomains?.(),
          ),
          commands: [
            ...reloadCommand(key, version),
            ...commands.splice(0, commands.length),
          ],
          ok: true,
        },
        origin,
      );
    },

    "POST /resolve": async (request, response, origin) => {
      if (!pairing.authorized(origin, request)) {
        json(response, 403, EXTENSION_REQUIRED);
        return;
      }
      try {
        const raw = await readBody(request, MAX_CAPTURE_PAYLOAD);
        if (raw === null) {
          json(
            response,
            413,
            { ok: false, message: "Capture payload is too large." },
            origin,
          );
          return;
        }
        const { body, status } = await resolveCapture(JSON.parse(raw));
        json(response, status, body, origin);
      } catch {
        json(
          response,
          400,
          { ok: false, message: "Invalid capture payload." },
          origin,
        );
      }
    },
  };

  // Web pages cannot pass the preflight, so they cannot send the pairing key.
  function preflight(response, origin) {
    if (!isAllowedOrigin(origin)) {
      json(response, 403, EXTENSION_REQUIRED);
      return;
    }
    response.writeHead(204, {
      "Access-Control-Allow-Headers":
        "content-type,x-media-scout-pairing,x-media-scout-version",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Max-Age": "600",
      Vary: "Origin",
    });
    response.end();
  }

  // The extension asks how its request to connect went. The unguessable id is
  // the credential; Chrome sends no Origin on an extension's GET.
  function pairRequestStatus(response, origin, id) {
    const answer =
      origin && !isAllowedOrigin(origin) ? null : pairing.requestStatus(id);
    if (!answer) {
      json(response, 404, { ok: false, status: "expired" }, origin);
      return;
    }
    json(response, 200, { ok: true, ...answer }, origin);
  }

  server = http.createServer((request, response) => {
    const origin = request.headers.origin || "";
    proxies.prune();
    if (proxies.handle(request, response)) return;
    if (request.method === "OPTIONS") {
      preflight(response, origin);
      return;
    }
    const pairStatus =
      request.method === "GET" &&
      request.url?.match(/^\/pair-request\/([a-f0-9-]+)$/i);
    if (pairStatus) {
      pairRequestStatus(response, origin, pairStatus[1]);
      return;
    }
    const route = routes[`${request.method} ${request.url}`];
    if (route) {
      route(request, response, origin);
      return;
    }
    json(response, 404, { ok: false, message: "Not found." }, origin);
  });

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });

  server.shutdown = () => {
    server.close();
    for (const socket of sockets) socket.destroy();
    sockets.clear();
  };
  // Of the extensions running now.
  server.extensionVersions = () =>
    [...extensions.values()]
      .filter(({ seenAt }) => Date.now() - seenAt < EXTENSION_SEEN_MS)
      .map(({ version }) => version);
  server.isPaired = () => pairing.isPaired();
  server.proxyMedia = (...args) => proxies.proxyMedia(...args);
  server.enqueueCommand = (command) => {
    commands.push(command);
    if (commands.length > MAX_COMMANDS) {
      commands.splice(0, commands.length - MAX_COMMANDS);
    }
  };
  server.listen(port, "127.0.0.1");
  return server;
}

module.exports = {
  ALLOWED_EXTENSION_ORIGINS,
  DEFAULT_BRIDGE_PORT,
  isAllowedOrigin,
  probeMedia,
  startCaptureBridge,
};

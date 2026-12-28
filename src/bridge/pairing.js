"use strict";

const crypto = require("node:crypto");
const { isAllowedOrigin } = require("./respond");

const PAIR_REQUEST_TTL_MS = 60 * 1000;
const MAX_WRONG_CODES = 20;

// Which extensions may use the bridge. An extension asks to connect, the user
// clicks Allow in the app, and the extension gets a key. Extensions paired
// before keys existed still use the six-digit code.
class Pairing {
  constructor({
    approvePairing,
    code = "",
    onTokensChanged,
    requestTtlMs = PAIR_REQUEST_TTL_MS,
    tokens = new Set(),
  } = {}) {
    this.approvePairing = approvePairing;
    this.code = String(code);
    this.onTokensChanged = onTokensChanged;
    this.requestTtlMs = requestTtlMs;
    // The caller owns the keys, so they survive a bridge restart and can be
    // revoked.
    this.tokens = tokens;
    this.request = null;
    this.pairedOrigin = "";
    this.pairedByCode = false;
    this.wrongCodes = 0;
  }

  get codeRequired() {
    return Boolean(this.code);
  }

  get canAskToConnect() {
    return Boolean(this.approvePairing);
  }

  get requestPending() {
    return this.request?.status === "pending";
  }

  isPaired() {
    return Boolean(this.pairedOrigin) || this.pairedByCode;
  }

  authorized(origin, request) {
    if (origin && !isAllowedOrigin(origin)) return false;
    const key = String(request?.headers["x-media-scout-pairing"] || "");
    if (this.tokens.has(key)) {
      this.pairedByCode = true;
      return true;
    }
    // The code stops working if something keeps guessing at it.
    const codeUsable = this.codeRequired && this.wrongCodes < MAX_WRONG_CODES;
    const codeMatches = codeUsable && key === this.code;
    if (/^\d{6}$/.test(key) && key !== this.code) this.wrongCodes += 1;
    // Chrome omits Origin on an extension's GET requests to a host it has
    // permission for, so the saved code alone reconnects it after a restart.
    // Web pages cannot send the custom header without a preflight carrying
    // their Origin, which OPTIONS rejects.
    if (!origin && codeMatches) {
      this.pairedByCode = true;
      return true;
    }
    if (!isAllowedOrigin(origin)) return false;
    if (!this.pairedOrigin && (!this.codeRequired || codeMatches)) {
      this.pairedOrigin = origin;
    }
    return (
      origin === this.pairedOrigin &&
      (!key || codeMatches || !this.codeRequired)
    );
  }

  // Asks the user to allow an extension, showing it the number the extension
  // shows too.
  startRequest() {
    const controller = new AbortController();
    const entry = {
      id: crypto.randomUUID(),
      number: String(crypto.randomInt(10, 100)),
      status: "pending",
      token: "",
    };
    const timer = setTimeout(() => {
      entry.status = "expired";
      controller.abort();
    }, this.requestTtlMs);
    timer.unref?.();
    const settle = (approved) => {
      if (entry.status !== "pending") return;
      clearTimeout(timer);
      entry.status = approved ? "approved" : "denied";
      if (!approved) return;
      entry.token = crypto.randomBytes(32).toString("hex");
      this.tokens.add(entry.token);
      this.onTokensChanged?.();
    };
    this.request = entry;
    Promise.resolve(
      this.approvePairing({ number: entry.number, signal: controller.signal }),
    ).then(
      (approved) => settle(approved === true),
      () => settle(false),
    );
    return entry;
  }

  // The answer to request `id`, or null for another or a forgotten one. The
  // request is forgotten once it is answered.
  requestStatus(id) {
    if (this.request?.id !== id) return null;
    const { status, token } = this.request;
    if (status !== "pending") this.request = null;
    return { status, token };
  }
}

module.exports = { Pairing };

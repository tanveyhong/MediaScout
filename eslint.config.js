"use strict";

const nodeGlobals = {
  AbortController: "readonly",
  AbortSignal: "readonly",
  Buffer: "readonly",
  Headers: "readonly",
  Response: "readonly",
  TextDecoder: "readonly",
  URL: "readonly",
  URLSearchParams: "readonly",
  __dirname: "readonly",
  console: "readonly",
  fetch: "readonly",
  module: "readonly",
  process: "readonly",
  require: "readonly",
  setImmediate: "readonly",
  setInterval: "readonly",
  setTimeout: "readonly",
  clearInterval: "readonly",
  clearTimeout: "readonly",
  WebAssembly: "readonly",
};

const rules = {
  "no-constant-condition": "error",
  "no-duplicate-imports": "error",
  "no-undef": "error",
  "no-unreachable": "error",
  "no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
};

module.exports = [
  {
    files: ["src/**/*.js", "scripts/**/*.js", "test/**/*.js"],
    ignores: ["src/renderer/**"],
    languageOptions: { ecmaVersion: 2024, globals: nodeGlobals },
    rules,
  },
  {
    files: ["src/renderer/**/*.js"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      globals: {
        Option: "readonly",
        URL: "readonly",
        clearInterval: "readonly",
        clearTimeout: "readonly",
        console: "readonly",
        document: "readonly",
        setInterval: "readonly",
        setTimeout: "readonly",
        window: "readonly",
      },
    },
    rules,
  },
  {
    files: ["browser-extension/**/*.js"],
    languageOptions: {
      ecmaVersion: 2024,
      globals: {
        AbortSignal: "readonly",
        chrome: "readonly",
        clearTimeout: "readonly",
        document: "readonly",
        innerHeight: "readonly",
        innerWidth: "readonly",
        location: "readonly",
        MutationObserver: "readonly",
        navigator: "readonly",
        performance: "readonly",
        setInterval: "readonly",
        setTimeout: "readonly",
        TextDecoder: "readonly",
        URL: "readonly",
        fetch: "readonly",
        window: "readonly",
        XMLHttpRequest: "readonly",
      },
    },
    rules: {
      "no-constant-condition": "error",
      "no-undef": "error",
      "no-unreachable": "error",
      "no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
];

// Small helpers every part of the window uses.

export const $ = (selector) => document.querySelector(selector);

export function element(tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

export const plural = (count, word) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

export function formatBytes(bytes) {
  if (!bytes) return "Size unknown";
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  return `${(bytes / 1024 ** exponent).toFixed(exponent > 1 ? 1 : 0)} ${units[exponent]}`;
}

const toast = $("#toast");
let toastTimer;

export function showToast(message, duration = 2200) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add("visible");
  toastTimer = setTimeout(() => toast.classList.remove("visible"), duration);
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

// Share messages wrap a link in other text, so only words shaped like a link
// count: anything with http(s)://, or a domain name with an optional path.
export function linksIn(text) {
  return [
    ...new Set(
      String(text)
        .split(/\s+/)
        .filter(
          (word) =>
            /^https?:\/\/\S+$/i.test(word) ||
            /^(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(word),
        ),
    ),
  ];
}

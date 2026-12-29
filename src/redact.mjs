import os from "node:os";

const MASK = "[REDACTED]";
const PATTERNS = [
  /_\|WARNING:-DO-NOT-SHARE[^\s"']*/gi,
  /(\.ROBLOSECURITY\s*[=:]\s*)[^\s;"']+/gi,
  /((?:x-api-key|api[_-]?key|authorization|password|secret|token)["']?\s*[=:]\s*["']?)(?:Bearer\s+|Basic\s+)?[^\s"',;}]+/gi,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];

/** Builds a sanitizer that masks credential-shaped text and hides local paths. Best effort, not a guarantee. */
export function createSanitizer({ root } = {}) {
  const home = os.homedir();

  function text(value, max = 1000) {
    // Strip ANSI sequences first, so escape codes cannot split a secret and evade matching.
    let out = String(value)
      .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g, "")
      .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "");
    for (const pattern of PATTERNS) {
      out = out.replace(pattern, (_match, prefix) => (typeof prefix === "string" ? prefix : "") + MASK);
    }
    if (root) out = out.split(root).join("<project>");
    if (home && home !== "/") out = out.split(home).join("<home>");
    return out.length > max ? `${out.slice(0, max)}… [truncated]` : out;
  }
  function deep(value) {
    if (typeof value === "string") return text(value);
    if (Array.isArray(value)) return value.map(deep);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, deep(item)]));
    }
    return value;
  }
  return { text, deep };
}

/** True when text contains something shaped like a credential. Used to refuse fixtures. */
export function looksSecret(value) {
  return PATTERNS.some((pattern) => {
    pattern.lastIndex = 0;
    const hit = pattern.test(value);
    pattern.lastIndex = 0;
    return hit;
  });
}

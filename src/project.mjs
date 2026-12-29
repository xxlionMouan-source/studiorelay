import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { invalid } from "./errors.mjs";
import { looksSecret } from "./redact.mjs";

export const MANIFEST = "relay.manifest.json";
export const MODES = ["local", "cloud-simulated"];
const MAX_FIXTURE = 64 * 1024;

export const TOOL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const VERSION = JSON.parse(fs.readFileSync(path.join(TOOL_ROOT, "package.json"), "utf8")).version;

export const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** Strict object check: every listed key present, nothing else. */
export function exactKeys(value, keys, where) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid("SCHEMA", `${where} must be an object`);
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw invalid("SCHEMA", `${where}: unknown field "${key}"`);
  for (const key of keys) if (!Object.hasOwn(value, key)) throw invalid("SCHEMA", `${where}: missing field "${key}"`);
}

/** Reads a regular file inside root, refusing traversal and symlinks at any level. */
export function readInside(root, relative, maxBytes) {
  const realRoot = fs.realpathSync(root);
  const full = path.join(realRoot, relative);
  let real;
  try {
    real = fs.realpathSync(full);
  } catch {
    throw invalid("FILE_MISSING", `${relative} was not found`);
  }
  if (real !== full) throw invalid("PATH_ESCAPE", `${relative} is a symlink or leaves the project`);
  const stat = fs.statSync(real);
  if (!stat.isFile()) throw invalid("FILE_MISSING", `${relative} is not a regular file`);
  if (stat.size > maxBytes) throw invalid("FILE_TOO_LARGE", `${relative} is larger than ${maxBytes} bytes`);
  return fs.readFileSync(real);
}

export function parseJson(buffer, where) {
  try {
    return JSON.parse(buffer.toString("utf8"));
  } catch {
    throw invalid("BAD_JSON", `${where} is not valid JSON`);
  }
}

export function loadManifest(root) {
  const raw = readInside(root, MANIFEST, 256 * 1024);
  const data = parseJson(raw, MANIFEST);
  exactKeys(data, ["schemaVersion", "tests"], MANIFEST);
  if (data.schemaVersion !== 1) throw invalid("SCHEMA", "schemaVersion must be 1");
  if (!Array.isArray(data.tests) || data.tests.length < 1 || data.tests.length > 100) {
    throw invalid("SCHEMA", "tests must contain 1 to 100 entries");
  }
  const ids = new Set();
  for (const [index, test] of data.tests.entries()) {
    const where = `tests[${index}]`;
    exactKeys(test, ["id", "title", "script", "sha256", "modes", "timeoutSeconds"], where);
    if (typeof test.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(test.id)) throw invalid("SCHEMA", `${where}.id is invalid`);
    if (ids.has(test.id)) throw invalid("SCHEMA", `duplicate test id "${test.id}"`);
    ids.add(test.id);
    if (typeof test.title !== "string" || !test.title.trim() || test.title.length > 120) throw invalid("SCHEMA", `${where}.title is invalid`);
    if (typeof test.script !== "string" || !/^fixtures\/[a-z0-9][a-z0-9._-]*\.luau$/.test(test.script)) {
      throw invalid("SCHEMA", `${where}.script must be a file directly in fixtures/ ending in .luau`);
    }
    if (typeof test.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(test.sha256)) throw invalid("SCHEMA", `${where}.sha256 is invalid`);
    if (!Array.isArray(test.modes) || !test.modes.length || new Set(test.modes).size !== test.modes.length || !test.modes.every((item) => MODES.includes(item))) {
      throw invalid("SCHEMA", `${where}.modes must list "local" and/or "cloud-simulated"`);
    }
    if (!Number.isInteger(test.timeoutSeconds) || test.timeoutSeconds < 1 || test.timeoutSeconds > 60) {
      throw invalid("SCHEMA", `${where}.timeoutSeconds must be an integer from 1 to 60`);
    }
  }
  return { tests: data.tests, sha256: sha256(raw) };
}

// A screening aid, not a sandbox: the review and hash pin are the approval. Scans comments too, on purpose.
const DENIED = [
  "game", "Game", "workspace", "Workspace", "script", "plugin", "_G", "shared", "require", "getfenv", "setfenv",
  "loadstring", "debug", "settings", "UserSettings", "newproxy", "DataModel", "GetService", "FindService",
  "HttpService", "HttpRbxApiService", "DataStoreService", "MemoryStoreService", "MessagingService",
  "MarketplaceService", "TeleportService", "AssetService", "InsertService", "OpenCloudService",
];
const DENIED_RE = new RegExp(`(?<![A-Za-z0-9_])(${DENIED.join("|")})(?![A-Za-z0-9_])|\\b\\w*(?:RequestAsync|GetAsync|PostAsync|SetAsync|UpdateAsync|RemoveAsync|PublishAsync|SavePlaceAsync|CreatePlaceAsync|Purchase\\w*)\\b`);

export function screenFixture(source, where) {
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/.test(source)) {
    throw invalid("FIXTURE_HIDDEN_CHARS", `${where} contains control or invisible characters`);
  }
  const hit = DENIED_RE.exec(source);
  if (hit) {
    const line = source.slice(0, hit.index).split("\n").length;
    throw invalid("FIXTURE_CAPABILITY", `${where}:${line} uses "${hit[0]}", which fixtures may not reference`);
  }
  if (looksSecret(source)) throw invalid("FIXTURE_SECRET", `${where} contains something shaped like a credential`);
}

export function loadFixture(root, test) {
  const raw = readInside(root, test.script, MAX_FIXTURE);
  const actual = sha256(raw);
  if (actual !== test.sha256) {
    throw invalid("HASH_MISMATCH", `${test.script} does not match its approved sha256. Review the file, then run "hash" and update the manifest.`);
  }
  const source = raw.toString("utf8");
  if (Buffer.compare(Buffer.from(source, "utf8"), raw) !== 0) throw invalid("FIXTURE_ENCODING", `${test.script} is not valid UTF-8`);
  screenFixture(source, test.script);
  return source;
}

export function findTest(manifest, id) {
  const test = manifest.tests.find((item) => item.id === id);
  if (!test) throw invalid("NOT_ALLOWLISTED", "that test id is not in relay.manifest.json");
  return test;
}

/**
 * Commit of `dir`, and whether `paths` are byte-identical to it. `clean` is null outside git.
 * Compares raw bytes with HEAD instead of asking `git status`: status runs programs named in the
 * repository's own config (fsmonitor, filters) and trusts assume-unchanged flags that hide edits.
 */
function treeState(dir, paths) {
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], {
    cwd: TOOL_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000, maxBuffer: 16 * 1024 * 1024,
    env: { ...childEnv(), GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" },
  });
  let commit;
  let listing;
  try {
    commit = git("rev-parse", "--verify", "HEAD").trim();
    listing = git("ls-tree", "-r", "-z", commit, "--", ...paths);
  } catch {
    return { commit: null, clean: null };
  }
  const expected = new Map(listing.split("\0").filter(Boolean).map((line) => [line.slice(line.indexOf("\t") + 1), line.slice(0, line.indexOf("\t")).split(" ")]));
  const matches = (relative) => {
    const full = path.join(dir, relative);
    const stat = fs.lstatSync(full);
    if (stat.isDirectory()) return fs.readdirSync(full).every((name) => matches(`${relative}/${name}`));
    const [mode, , id] = expected.get(relative) ?? [];
    if (!stat.isFile() || !/^100/.test(mode ?? "") || stat.size > 1024 * 1024) return false;
    const data = fs.readFileSync(full);
    expected.delete(relative);
    return createHash(id.length === 64 ? "sha256" : "sha1").update(`blob ${data.length}\0`).update(data).digest("hex") === id;
  };
  try {
    return { commit, clean: paths.every(matches) && expected.size === 0 };
  } catch {
    return { commit, clean: false }; // missing or unreadable
  }
}

/** The approved inputs in the project being tested. */
export const gitState = (root, test) => treeState(root, [MANIFEST, test ? test.script : "fixtures"]);

/** Children get only what they need to start. Other variables, including any secrets, are dropped. */
export function childEnv(env = process.env) {
  const keep = ["PATH", "Path", "PATHEXT", "HOME", "USERPROFILE", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR", "LOCALAPPDATA", "APPDATA"];
  return Object.fromEntries(keep.filter((key) => env[key] !== undefined).map((key) => [key, env[key]]));
}

import "./no-network.mjs"; // first: no test can use the network even when a file is run directly
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sha256 } from "../src/project.mjs";

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CLI = path.join(ROOT, "bin", "studiorelay.mjs");
// Credential-shaped only once joined, so secret scanners do not flag this repository.
export const FAKE_TOKEN = ["gh", "p_", "FAKEtestonly0123456789abcdef"].join("");
const guard = pathToFileURL(path.join(ROOT, "test", "no-network.mjs")).href;
export const testEnv = (extra = {}) => ({ ...process.env, NODE_OPTIONS: `--import ${guard}`, ...extra });

/** A temporary project: fixtures maps file name to source. */
export function project(t, fixtures = {}, { tests, mutate } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "relay-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "fixtures"));
  for (const [name, source] of Object.entries(fixtures)) fs.writeFileSync(path.join(root, "fixtures", name), source);
  const manifest = { schemaVersion: 1, tests: tests ?? Object.entries(fixtures).map(([name, source]) => ({
    id: name.replace(".luau", ""), title: name, script: `fixtures/${name}`, sha256: sha256(source), modes: ["local", "cloud-simulated"], timeoutSeconds: 5,
  })) };
  mutate?.(manifest);
  fs.writeFileSync(path.join(root, "relay.manifest.json"), JSON.stringify(manifest));
  return root;
}

export function commitAll(root) {
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, stdio: "ignore" });
  git("init", "-q"); git("add", "-A"); git("commit", "-qm", "fixture");
}

export function cli(args, { env, input } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: testEnv(env), stdio: ["pipe", "pipe", "pipe"] });
    let stdout = ""; let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input ?? "");
  });
}

/** Windows needs Developer Mode or elevation to create symlinks. */
export const canSymlink = (() => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "relay-link-"));
  try { fs.symlinkSync(path.join(folder, "x"), path.join(folder, "y")); return true; } catch { return false; } finally { fs.rmSync(folder, { recursive: true, force: true }); }
})();

export const PASSING = 'return function(t)\n\tt.case("ok", function() t.equal(1 + 1, 2) end)\nend\n';
export const wrap = (body) => `return function(t)\n${body}\nend\n`;

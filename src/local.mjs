import { spawn } from "node:child_process";
import path from "node:path";
import { compose, readResult } from "./compose.mjs";
import { blocked, failed, invalid } from "./errors.mjs";
import { childEnv, TOOL_ROOT } from "./project.mjs";

const RUNTIME = path.join(TOOL_ROOT, "runtime");
const HOST = path.join(RUNTIME, "lune-host.luau");
const MAX_OUTPUT = 1024 * 1024;

/** Runs Lune without a shell. Kills it on timeout, cancellation or excess output (on POSIX, the whole process group). */
function startLune(args, { input = "", timeoutMs, signal, env = process.env }) {
  const command = env.STUDIORELAY_LUNE || "lune";
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(failed("CANCELLED", "The run was cancelled"));
    const group = process.platform !== "win32";
    // A fixed cwd, because Windows looks there before PATH: a "lune.exe" in the caller's folder must not be used.
    const child = spawn(command, args, { cwd: RUNTIME, env: childEnv(env), stdio: ["pipe", "pipe", "pipe"], detached: group, windowsHide: true });
    const out = [];
    let size = 0;
    let stop = null;
    const kill = (error) => {
      stop ??= error;
      try {
        if (group) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch { /* already gone */ }
    };
    const onAbort = () => kill(failed("CANCELLED", "The run was cancelled"));
    const timer = setTimeout(() => kill(failed("TIMEOUT", `Local Luau exceeded ${timeoutMs / 1000}s and was stopped`)), timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    const collect = (keep) => (chunk) => {
      size += chunk.length;
      if (size > MAX_OUTPUT) kill(failed("OUTPUT_LIMIT", "Local Luau produced too much output and was stopped"));
      else if (keep) out.push(chunk);
    };
    child.stdout.on("data", collect(true));
    child.stderr.on("data", collect(false));
    child.stdin.on("error", () => {});
    child.on("error", () => {
      stop ??= blocked("LUNE_MISSING", "Lune was not found. Install it and put it on PATH, or set STUDIORELAY_LUNE to its full path.");
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (stop) reject(stop);
      else resolve({ code, stdout: Buffer.concat(out).toString("utf8") });
    });
    child.stdin.end(input);
  });
}

function payload({ code, stdout }) {
  const lines = stdout.split("\n").filter((line) => line.startsWith("STUDIORELAY "));
  if (code !== 0 || lines.length !== 1) throw failed("RUNTIME_CRASH", `Lune ended without a result (exit code ${code})`);
  try {
    return JSON.parse(lines[0].slice("STUDIORELAY ".length));
  } catch {
    throw failed("MALFORMED_RESULT", "Lune returned unreadable output");
  }
}

export async function luneVersion(options = {}) {
  const { code, stdout } = await startLune(["--version"], { timeoutMs: 10_000, ...options });
  const version = /^lune (\d+\.\d+\.\d+)/.exec(stdout)?.[1];
  if (code !== 0 || !version) throw blocked("LUNE_MISSING", "The configured Lune program did not report a Lune version");
  return version;
}

/** Real Luau compile of the fixture by itself. Also proves it cannot break out of the harness wrapper. */
export async function compileFixture(source, options = {}) {
  const reply = payload(await startLune(["run", HOST, "compile"], { input: source, timeoutMs: 15_000, ...options }));
  if (reply.compiled !== true) throw invalid("FIXTURE_SYNTAX", `The fixture does not compile: ${reply.problem ?? "unknown error"}`);
}

export async function runLocal(source, { nonce, timeoutSeconds, signal, env }) {
  const input = compose(source, { nonce });
  const reply = payload(await startLune(["run", HOST], { input, timeoutMs: timeoutSeconds * 1000, signal, env }));
  const logs = Array.isArray(reply.logs) ? reply.logs : [];
  if (reply.dropped > 0) logs.push({ level: "RELAY", message: `${reply.dropped} further log lines were dropped` });
  if (reply.result === undefined) throw failed("RUNTIME_CRASH", `The harness did not finish: ${reply.problem ?? "unknown error"}`);
  return { ...readResult(reply.result, { nonce }), logs };
}

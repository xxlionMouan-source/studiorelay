import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { invalid } from "./errors.mjs";
import { serveMcp } from "./mcp.mjs";
import { loadManifest, MODES, readInside, screenFixture, sha256, TOOL_ROOT } from "./project.mjs";
import { createSanitizer } from "./redact.mjs";
import { toMarkdown, toText } from "./report.mjs";
import { checkTests, doctor, exitCode, runTest } from "./runner.mjs";
import { SCENARIOS } from "./simulate.mjs";

const HELP = `StudioRelay — run approved Luau tests offline and say exactly what the result proves.

Usage: studiorelay <command> [options]

  list                       Show the approved tests
  check                      Validate the manifest, hashes and Luau syntax (runs no fixture)
  run <test-id> | --all      Run approved tests
      --mode <mode>          ${MODES.join(" | ")} (default: local)
      --scenario <name>      For cloud-simulated: ${SCENARIOS.join(", ")}
      --out <new-folder>     Also write report.json and report.md
  doctor                     Show which modes are ready
  hash fixtures/<file>       Print a reviewed fixture's SHA-256 for the manifest
  mcp                        Start the MCP server on stdio

Common options: --project <folder>  --json  --help

Exit codes: 0 pass, 1 test failed, 2 invalid input, 3 run error, 4 blocked or skipped, 5 simulation only
`;

const ALLOWED = {
  list: ["project", "json"], check: ["project", "json"], doctor: ["project", "json"], hash: ["project"], mcp: ["project"],
  run: ["project", "json", "all", "mode", "scenario", "out"],
};

export async function main(argv, { env = process.env, stdout = process.stdout, stderr = process.stderr } = {}) {
  let clean = createSanitizer();
  const print = (value) => stdout.write(value);
  try {
    let parsed;
    try {
      parsed = parseArgs({ args: argv, allowPositionals: true, options: {
        all: { type: "boolean" }, mode: { type: "string" }, scenario: { type: "string" }, out: { type: "string" },
        project: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean" },
      } });
    } catch {
      throw invalid("USAGE", "Unknown or incomplete option. Run with --help."); // never echoes the argument
    }
    const { values, positionals: [command, ...rest] } = parsed;
    if (values.help || !command) { print(HELP); return values.help ? 0 : 2; }
    if (!Object.hasOwn(ALLOWED, command)) throw invalid("USAGE", "Unknown command. Run with --help.");
    for (const key of Object.keys(values)) if (!ALLOWED[command].includes(key)) throw invalid("USAGE", `--${key} does not apply to ${command}`);
    if (rest.length > (["run", "hash"].includes(command) ? 1 : 0)) throw invalid("USAGE", "Too many arguments. Run with --help.");
    let root;
    try { root = fs.realpathSync(values.project ?? TOOL_ROOT); } catch { throw invalid("USAGE", "The project folder was not found"); }
    clean = createSanitizer({ root });
    const show = (data, text) => print(values.json ? `${JSON.stringify(clean.deep(data), null, 2)}\n` : text);

    if (command === "mcp") return await serveMcp({ root, env });
    if (command === "list") {
      const { tests } = loadManifest(root);
      show({ tests }, tests.map((item) => `${item.id}  (${item.modes.join(", ")})  ${clean.text(item.title)}\n`).join(""));
      return 0;
    }
    if (command === "hash") {
      if (!/^fixtures\/[a-z0-9][a-z0-9._-]*\.luau$/.test(rest[0] ?? "")) throw invalid("USAGE", "Give a path such as fixtures/example.luau");
      const raw = readInside(root, rest[0], 64 * 1024);
      screenFixture(raw.toString("utf8"), rest[0]);
      print(`${sha256(raw)}\n`);
      return 0;
    }
    if (command === "check") {
      const result = await checkTests({ root, env });
      show(result, [`${result.status}  ${result.evidence}`, `Lune: ${result.lune ?? "not found, so syntax was not checked"}`,
        ...result.tests.map((item) => `  ${item.ok ? "ok  " : "FAIL"} ${item.id}${item.ok ? "" : ` — ${item.code}: ${clean.text(item.message)}`}`), ""].join("\n"));
      return exitCode([result]);
    }
    if (command === "doctor") {
      const result = await doctor({ root, env });
      show(result, [`Local Luau:      ${result.local.ready ? `ready (Lune ${result.local.lune})` : result.local.problem}`,
        "Simulated cloud: ready (canned replies, not Roblox)", `Network:         ${result.network}`, ""].join("\n"));
      return 0;
    }

    if (Boolean(values.all) === Boolean(rest[0])) throw invalid("USAGE", "Give one test id or --all");
    if (values.out && fs.existsSync(values.out)) throw invalid("OUT_EXISTS", "The --out folder already exists; choose a new one");
    const abort = new AbortController();
    const onSignal = () => abort.abort();
    process.once("SIGINT", onSignal).once("SIGTERM", onSignal);
    const reports = [];
    try {
      const ids = values.all ? loadManifest(root).tests.map((item) => item.id) : rest;
      for (const testId of ids) {
        reports.push(clean.deep(await runTest({ root, testId, mode: values.mode ?? "local", scenario: values.scenario, env, signal: abort.signal })));
      }
    } finally {
      process.off("SIGINT", onSignal).off("SIGTERM", onSignal);
    }
    if (values.out) {
      fs.mkdirSync(values.out, { recursive: true });
      fs.writeFileSync(path.join(values.out, "report.json"), `${JSON.stringify(reports, null, 2)}\n`, { flag: "wx" });
      fs.writeFileSync(path.join(values.out, "report.md"), toMarkdown(reports), { flag: "wx" });
    }
    show(reports, toText(reports));
    return exitCode(reports);
  } catch (error) {
    const known = error.status ? error : { status: "ERROR", code: "INTERNAL", message: "Unexpected internal error" };
    stderr.write(`${known.status} ${known.code}: ${clean.text(known.message)}\n`);
    return exitCode([known]);
  }
}

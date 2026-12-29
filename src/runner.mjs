import { randomBytes, randomUUID } from "node:crypto";
import { failed, invalid } from "./errors.mjs";
import { compileFixture, luneVersion, runLocal } from "./local.mjs";
import { findTest, gitState, loadFixture, loadManifest, MODES, VERSION } from "./project.mjs";
import { cannedReplies, replay, SCENARIOS } from "./simulate.mjs";

export const EVIDENCE = {
  none: { kind: "none", label: "NO RUNTIME EVIDENCE", real: false, proves: "Nothing was executed." },
  local: { kind: "local-luau", label: "REAL LOCAL LUAU", real: true, proves: "The fixture's Luau logic ran in the standalone Lune runtime. This is not the Roblox engine." },
  simulated: { kind: "simulated-cloud", label: "SIMULATED CLOUD — NOT ROBLOX", real: false, proves: "Only StudioRelay's handling of canned replies. The fixture did not run in this mode." },
};

/** Which modes can run here. Starts `lune --version` and nothing else. */
export async function doctor({ root, env = process.env }) {
  loadManifest(root);
  let lune = null;
  let problem = null;
  try { lune = await luneVersion({ env }); } catch (error) { problem = error.message; }
  return { version: VERSION, local: { ready: lune !== null, lune, problem }, cloudSimulated: { ready: true }, network: "This build has no network client and no live mode." };
}

/** Static validation plus a real Luau compile when Lune is present. */
export async function checkTests({ root, env = process.env, signal }) {
  const manifest = loadManifest(root);
  let lune = null;
  try {
    lune = await luneVersion({ env, signal });
  } catch (error) {
    if (error.code !== "LUNE_MISSING") throw error;
  }
  const tests = [];
  for (const test of manifest.tests) {
    try {
      const source = loadFixture(root, test);
      if (lune) await compileFixture(source, { env, signal });
      tests.push({ id: test.id, ok: true, static: "PASS", compile: lune ? "PASS" : "BLOCKED" });
    } catch (error) {
      if (!error.status || error.code === "CANCELLED") throw error;
      tests.push({ id: test.id, ok: false, code: error.code, message: error.message });
    }
  }
  const status = tests.some((item) => !item.ok) ? "INVALID" : lune ? "PASS" : "BLOCKED";
  return { status, evidence: "Static checks and Luau compilation only. No fixture was executed.", manifestSha256: manifest.sha256, lune, tests };
}

export async function runTest({ root, testId, mode, scenario, env = process.env, signal }) {
  const started = Date.now();
  const report = {
    reportVersion: 1, runId: randomUUID(), startedAt: new Date(started).toISOString(), durationMs: 0,
    mode, status: "ERROR", reason: null, evidence: EVIDENCE.none, test: null, source: null, tool: { version: VERSION },
    environment: { node: process.version, platform: `${process.platform}-${process.arch}`, lune: null },
    simulation: null, cases: [], logs: [],
  };
  const simulated = mode === "cloud-simulated";
  let replaying = false; // the canned replay has begun, so its label applies even to errors
  try {
    if (!MODES.includes(mode)) throw invalid("BAD_MODE", `mode must be one of: ${MODES.join(", ")}`);
    if (scenario !== undefined && !simulated) throw invalid("BAD_SCENARIO", "a scenario is only valid with cloud-simulated");
    if (scenario !== undefined && !SCENARIOS.includes(scenario)) throw invalid("BAD_SCENARIO", `scenario must be one of: ${SCENARIOS.join(", ")}`);
    const manifest = loadManifest(root);
    const test = findTest(manifest, testId);
    report.test = { id: test.id, title: test.title, script: test.script, sha256: test.sha256, manifestSha256: manifest.sha256 };
    const source = loadFixture(root, test);
    report.source = gitState(root, test);
    if (!test.modes.includes(mode)) {
      report.status = "SKIPPED";
      report.reason = { code: "MODE_NOT_LISTED", message: `The manifest does not list this test for ${mode}` };
      return report;
    }
    const nonce = randomBytes(16).toString("hex");
    if (simulated) {
      report.simulation = { scenario: scenario ?? "success", replies: 0 };
      replaying = true;
      const outcome = replay(cannedReplies(report.simulation.scenario, nonce), { nonce, timeoutSeconds: test.timeoutSeconds, stats: report.simulation });
      Object.assign(report, outcome, { status: `SIMULATED_${outcome.status}`, evidence: EVIDENCE.simulated });
    } else {
      report.environment.lune = await luneVersion({ env, signal });
      await compileFixture(source, { env, signal });
      Object.assign(report, await runLocal(source, { nonce, timeoutSeconds: test.timeoutSeconds, signal, env }), { evidence: EVIDENCE.local });
    }
  } catch (error) {
    const known = error.status ? error : failed("INTERNAL", "StudioRelay hit an unexpected internal error");
    report.status = replaying ? `SIMULATED_${known.status}` : known.status;
    report.reason = { code: known.code, message: known.message };
    report.logs = known.logs ?? [];
    if (replaying) report.evidence = EVIDENCE.simulated;
  } finally {
    report.durationMs = Date.now() - started;
  }
  return report;
}

/** 0 real pass, 1 test failed, 2 invalid input, 3 run error, 4 blocked or skipped, 5 simulation only. */
export function exitCode(reports) {
  const statuses = reports.map((item) => item.status);
  if (statuses.includes("FAIL")) return 1;
  if (statuses.includes("INVALID")) return 2;
  if (statuses.includes("ERROR")) return 3;
  if (statuses.some((item) => item.startsWith("SIMULATED_"))) return 5;
  if (statuses.includes("PASS") && statuses.every((item) => item === "PASS" || item === "SKIPPED")) return 0;
  return 4;
}

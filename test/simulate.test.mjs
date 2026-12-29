// SIMULATED: canned plain-data replies only. Nothing here is Roblox evidence.
import assert from "node:assert/strict";
import test from "node:test";
import { exitCode, runTest } from "../src/runner.mjs";
import { cannedReplies, replay, SCENARIOS, SIM_TASK } from "../src/simulate.mjs";
import { PASSING, project, ROOT, wrap } from "./helpers.mjs";

const nonce = "c".repeat(32);
const good = { protocol: 1, nonce, cases: [{ name: "a", ok: true, assertions: 1 }] };
const task = (state, extra) => ({ status: 200, body: { task: SIM_TASK, state, ...extra } });
const complete = (result) => task("COMPLETE", { results: [result] });
const play = (create, polls = [], stats) => replay({ create, polls, logs: [] }, { nonce, timeoutSeconds: 5, stats });
const queued = task("QUEUED");

test("every scenario has its expected label, status and exit code, and none is a plain PASS", async () => {
  const expected = {
    success: ["SIMULATED_PASS", undefined], "assertion-failure": ["SIMULATED_FAIL", "ASSERTION_FAILED"], "script-error": ["SIMULATED_ERROR", "REMOTE_FAILED"],
    "target-mismatch": ["SIMULATED_BLOCKED", "TARGET_MISMATCH"], unauthorized: ["SIMULATED_BLOCKED", "AUTH_REJECTED"], "rate-limited": ["SIMULATED_ERROR", "RATE_LIMITED"],
    "server-error": ["SIMULATED_ERROR", "SERVICE_ERROR"], stuck: ["SIMULATED_ERROR", "TIMEOUT"], "remote-cancelled": ["SIMULATED_ERROR", "REMOTE_CANCELLED"], malformed: ["SIMULATED_ERROR", "MALFORMED_RESULT"],
  };
  assert.deepEqual(Object.keys(expected).sort(), [...SCENARIOS].sort());
  for (const scenario of SCENARIOS) {
    const report = await runTest({ root: ROOT, testId: "cooldown-pass", mode: "cloud-simulated", scenario });
    assert.deepEqual([report.status, report.reason?.code], expected[scenario], scenario);
    assert.equal(report.evidence.kind, "simulated-cloud");
    assert.equal(report.evidence.real, false);
    assert.equal(exitCode([report]), 5);
  }
});

test("a simulated run never executes the fixture or starts Lune", async (t) => {
  const root = project(t, { "a.luau": wrap('t.case("would fail", function() t.expect(false) end)') });
  const report = await runTest({ root, testId: "a", mode: "cloud-simulated", env: { STUDIORELAY_LUNE: "/nope/lune" } });
  assert.equal(report.status, "SIMULATED_PASS");
  assert.equal(report.environment.lune, null);
  assert.match(report.cases[0].name, /fixture was not executed/);
});

test("a simulated run still refuses an unapproved change", async (t) => {
  const root = project(t, { "a.luau": PASSING }, { mutate: (m) => { m.tests[0].sha256 = "0".repeat(64); } });
  const report = await runTest({ root, testId: "a", mode: "cloud-simulated" });
  assert.equal(report.status, "INVALID");
  assert.equal(report.reason.code, "HASH_MISMATCH");
  assert.equal(report.evidence.kind, "none");
});

test("unusable or misdirected replies are refused", () => {
  const other = { status: 200, body: { task: "simulated/target-b/tasks/1", state: "COMPLETE", results: [good] } };
  assert.throws(() => play(other), { code: "TARGET_MISMATCH" });
  assert.throws(() => play(queued, [other]), { code: "TARGET_MISMATCH" });
  for (const body of [undefined, "x", {}, { task: SIM_TASK, state: "DONE" }]) assert.throws(() => play({ status: 200, body }), { code: "MALFORMED_RESPONSE" });
  for (const results of [undefined, [], [good, good], [{ ...good, nonce: "d".repeat(32) }]]) assert.throws(() => play(queued, [task("COMPLETE", { results })]), { code: "MALFORMED_RESULT" });
});

test("polling recovers from brief faults and gives up within limits", () => {
  assert.equal(play(queued, [{ status: 503 }, { status: 429 }, task("PROCESSING"), complete(good)]).status, "PASS");
  const down = { replies: 0 };
  assert.throws(() => play(queued, [{ status: 503 }], down), { code: "SERVICE_ERROR" });
  assert.equal(down.replies, 5);
  const revoked = { replies: 0 };
  assert.throws(() => play(queued, [{ status: 403 }], revoked), { code: "AUTH_REJECTED" });
  assert.equal(revoked.replies, 2);
  const stuck = { replies: 0 };
  assert.throws(() => play(queued, [task("PROCESSING")], stuck), { code: "TIMEOUT" });
  assert.ok(stuck.replies <= 41);
});

test("canned replies are plain data with no callable or address", () => {
  for (const scenario of SCENARIOS) {
    const replies = cannedReplies(scenario, nonce);
    assert.deepEqual(structuredClone(replies), replies); // throws on any function
    assert.ok(!JSON.stringify(replies).includes("://"));
  }
  assert.throws(() => cannedReplies("other", nonce), TypeError);
});

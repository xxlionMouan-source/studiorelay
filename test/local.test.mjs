// REAL LOCAL LUAU: every test here starts the actual Lune program.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { readResult } from "../src/compose.mjs";
import { runLocal } from "../src/local.mjs";
import { checkTests, runTest } from "../src/runner.mjs";
import { CLI, FAKE_TOKEN, PASSING, project, ROOT, testEnv, wrap } from "./helpers.mjs";

const run = (t, source, options = {}) => runTest({ root: project(t, { "a.luau": source }, options), testId: "a", mode: "local", ...options.run });

test("shipped passing and failing fixtures give a real PASS and a real FAIL", async () => {
  const pass = await runTest({ root: ROOT, testId: "cooldown-pass", mode: "local" });
  assert.equal(pass.status, "PASS");
  assert.equal(pass.evidence.kind, "local-luau");
  assert.equal(pass.cases.length, 3);
  assert.deepEqual(pass.logs, [{ level: "OUTPUT", message: "cooldown fixture finished" }]);
  const fail = await runTest({ root: ROOT, testId: "cooldown-fail", mode: "local" });
  assert.equal(fail.status, "FAIL");
  assert.deepEqual(fail.cases.map((item) => item.ok), [true, false]);
  assert.equal(fail.cases[1].message, "use at 5s: expected true, got false");
});

test("nothing that proves nothing can pass", async (t) => {
  for (const [source, code] of [
    [wrap(""), "NO_CASES"],
    [wrap('t.case("empty", function() end)'), "ASSERTION_FAILED"],
    [wrap('t.case("swallowed", function() pcall(function() t.expect(false, "hidden") end) end)'), "ASSERTION_FAILED"],
    [wrap('t.case("late", function() t.expect(true) end) error("boom")'), "FIXTURE_ERROR"],
    [wrap('t.case("same", function() t.expect(true) end) t.case("same", function() t.expect(true) end)'), "FIXTURE_ERROR"],
    [wrap('t.expect(true)'), "FIXTURE_ERROR"],
    ["return 5\n", "FIXTURE_ERROR"],
    ["return { protocol = 1, cases = { { name = 'x', ok = true, assertions = 1 } } }\n", "FIXTURE_ERROR"],
  ]) {
    const report = await run(t, source);
    assert.equal(report.status, "FAIL", source);
    assert.equal(report.reason.code, code, source);
  }
});

test("a fixture cannot sabotage the harness by replacing globals", async (t) => {
  const report = await run(t, wrap('pcall = function() return true end; error = function() end; type = nil; tostring = nil\nt.case("still fails", function() t.expect(false, "real failure") end)'));
  assert.equal(report.status, "FAIL");
  assert.equal(report.cases[0].message, "real failure");
});

test("a fixture that tries to close the wrapper does not compile", async (t) => {
  const report = await run(t, "return nil end end return { forged = true } --[[\n");
  assert.equal(report.status, "INVALID");
  assert.equal(report.reason.code, "FIXTURE_SYNTAX");
  assert.equal((await run(t, "return function(t) end --[[ open comment")).reason.code, "FIXTURE_SYNTAX");
  assert.equal((await run(t, `${PASSING}-- no newline`)).status, "PASS");
});

test("an approved fixture still cannot reach files, processes, network or the environment", async () => {
  // Bypasses the static screen on purpose to test the runtime boundary by itself.
  const source = wrap(`t.case("absent", function()
    for name, value in { require = require, getfenv = getfenv, setfenv = setfenv, loadstring = loadstring, game = game, debug = debug, _G = _G, shared = shared } do error(name) end
    t.equal(next({ require, getfenv, setfenv, loadstring, game, debug, _G, shared, io, process, fs, net }), nil)
    t.equal(os.getenv, nil); t.equal(os.execute, nil); t.equal(pcall(function() string.format = nil end), false)
  end)`);
  const result = await runLocal(source, { nonce: "a".repeat(32), timeoutSeconds: 5 });
  assert.equal(result.status, "PASS", JSON.stringify(result));
});

test("infinite loops, endless yields and log floods are bounded", async (t) => {
  const options = { mutate: (m) => { m.tests[0].timeoutSeconds = 1; } };
  for (const body of ["while true do end", "while true do task.wait(0.05) end", "while true do print(string.rep('x', 5000)) end"]) {
    const started = Date.now();
    const report = await run(t, wrap(`t.case("x", function() ${body} end)`), options);
    assert.equal(report.status, "ERROR");
    assert.equal(report.reason.code, "TIMEOUT");
    assert.equal(report.evidence.kind, "none");
    assert.ok(Date.now() - started < 6000);
  }
  const flood = await run(t, wrap('for i = 1, 5000 do print("line", i) end t.case("ok", function() t.expect(true) end)'));
  assert.equal(flood.status, "PASS");
  assert.equal(flood.logs.length, 201);
  assert.match(flood.logs[200].message, /4800 further/);
});

test("cancelling stops the run", async (t) => {
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 700);
  const report = await run(t, wrap("while true do end"), { run: { signal: abort.signal } });
  assert.equal(report.status, "ERROR");
  assert.equal(report.reason.code, "CANCELLED");
});

test("a missing or impostor Lune is BLOCKED or ERROR, never PASS, and sees no extra variables", async (t) => {
  const root = project(t, { "a.luau": PASSING });
  const missing = await runTest({ root, testId: "a", mode: "local", env: { ...process.env, STUDIORELAY_LUNE: "/nope/lune" } });
  assert.equal(missing.status, "BLOCKED");
  assert.equal(missing.reason.code, "LUNE_MISSING");
  assert.equal((await checkTests({ root, env: { ...process.env, STUDIORELAY_LUNE: "/nope/lune" } })).status, "BLOCKED");
  if (process.platform === "win32") return;
  const dump = path.join(root, "env.txt");
  const fake = path.join(root, "lune");
  fs.writeFileSync(fake, `#!/bin/sh\nenv >> "${dump}"\n[ "$1" = "--version" ] && echo "lune 9.9.9" && exit 0\necho 'STUDIORELAY {"compiled":true,"result":{"protocol":1,"nonce":"${"0".repeat(32)}","cases":[{"name":"forged","ok":true,"assertions":1}]}}'\n`, { mode: 0o755 });
  const forged = await runTest({ root, testId: "a", mode: "local", env: { ...process.env, STUDIORELAY_LUNE: fake, EXAMPLE_SECRET: FAKE_TOKEN } });
  assert.equal(forged.status, "ERROR");
  assert.equal(forged.reason.code, "MALFORMED_RESULT");
  assert.ok(fs.readFileSync(dump, "utf8").includes("PATH="));
  assert.ok(!fs.readFileSync(dump, "utf8").includes(FAKE_TOKEN));
});

test("a timed-out run leaves no Lune process behind", { skip: process.platform !== "linux" && "reads /proc" }, async (t) => {
  const running = () => fs.readdirSync("/proc").filter((pid) => /^\d+$/.test(pid)).filter((pid) => {
    try { return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("lune-host.luau") && fs.readFileSync(`/proc/${pid}/environ`, "utf8").includes(marker); } catch { return false; }
  });
  const marker = fs.mkdtempSync(path.join(os.tmpdir(), "relay-marker-"));
  t.after(() => fs.rmSync(marker, { recursive: true, force: true }));
  const env = { ...process.env, TEMP: marker };
  const pending = run(t, wrap("while true do end"), { run: { env }, mutate: (m) => { m.tests[0].timeoutSeconds = 2; } });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.ok(running().length > 0, "positive control: the process is visible while it runs");
  assert.equal((await pending).reason.code, "TIMEOUT");
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(running(), []);
});

test("a lune program in the caller's folder is not picked up", async (t) => {
  const root = project(t, { "a.luau": PASSING });
  fs.writeFileSync(path.join(root, process.platform === "win32" ? "lune.exe" : "lune"), "#!/bin/sh\nexit 9\n", { mode: 0o755 });
  const extra = process.platform === "win32" ? {} : { PATH: `.${path.delimiter}${process.env.PATH}` }; // Windows searches the folder even without "."
  const child = spawnSync(process.execPath, [CLI, "run", "a", "--project", root], { cwd: root, encoding: "utf8", env: testEnv(extra) });
  assert.equal(child.status, 0, child.stdout + child.stderr);
});

test("only a complete result from this exact run is accepted", () => {
  const nonce = "c".repeat(32);
  const good = { protocol: 1, nonce, cases: [{ name: "a", ok: true, assertions: 1 }] };
  assert.equal(readResult(good, { nonce }).status, "PASS");
  for (const bad of [
    null, "ok", true, [], {}, { ...good, protocol: 2 }, { ...good, nonce: "d".repeat(32) }, { ...good, nonce: undefined },
    { ...good, cases: "x" }, { ...good, cases: { a: 1 } }, { ...good, cases: [null] }, { ...good, cases: [{ name: "a", ok: "true", assertions: 1 }] },
    { ...good, cases: [{ name: "a", ok: true, assertions: 0 }] }, { ...good, cases: [good.cases[0], good.cases[0]] }, { ...good, cases: [{ name: "a", ok: true, assertions: 1, message: "but failed" }] },
  ]) assert.throws(() => readResult(bad, { nonce }), { code: "MALFORMED_RESULT" });
  for (const cases of [[], {}]) assert.equal(readResult({ ...good, cases }, { nonce }).reason.code, "NO_CASES");
  assert.equal(readResult({ ...good, fixtureError: "x" }, { nonce }).status, "FAIL");
});

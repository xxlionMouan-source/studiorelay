import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { cli, CLI, FAKE_TOKEN, PASSING, project, ROOT, testEnv, wrap } from "./helpers.mjs";

test("CLI: exit codes separate pass, fail, invalid, skipped and simulated", async (t) => {
  const root = project(t, { "a.luau": PASSING, "sim.luau": PASSING }, { mutate: (m) => { m.tests[1].modes = ["cloud-simulated"]; } });
  for (const [args, code] of [
    [["check"], 0], [["list"], 0], [["doctor"], 0], [["--help"], 0], [[], 2], [["run", "cooldown-pass"], 0], [["run", "cooldown-fail"], 1], [["run", "--all"], 1],
    [["run", "nope"], 2], [["run"], 2], [["run", "cooldown-pass", "--all"], 2], [["run", "cooldown-pass", "--mode", "prod"], 2], [["run", "cooldown-pass", "--scenario", "success"], 2],
    [["run", "cooldown-pass", "--mode", "cloud-simulated", "--scenario", "nope"], 2], [["deploy"], 2], [["constructor"], 2], [["run", "x", "--bogus"], 2], [["list", "--all"], 2],
    [["run", "cooldown-pass", "--mode", "cloud-simulated"], 5], [["hash", "fixtures/cooldown-pass.luau"], 0], [["hash", "../package.json"], 2], [["check", "--project", "/nope"], 2],
    [["run", "a", "--project", root], 0], [["run", "sim", "--project", root], 4], [["run", "--all", "--project", root], 0], [["run", "stacking", "--project", path.join(ROOT, "examples/inventory")], 0],
  ]) {
    const result = await cli(args);
    assert.equal(result.code, code, `${args.join(" ")}\n${result.stdout}${result.stderr}`);
  }
});

test("CLI: an unknown option is refused and its value is not echoed", async () => {
  for (const args of [["run", "--password", FAKE_TOKEN], [`--anything=${FAKE_TOKEN}`]]) {
    const result = await cli(args);
    assert.equal(result.code, 2);
    assert.ok(!(result.stdout + result.stderr).includes(FAKE_TOKEN));
  }
});

test("CLI: hostile output is sanitized in text, JSON and Markdown, and reports are never overwritten", async (t) => {
  const direct = project(t, { "a.luau": wrap(`print("${FAKE_TOKEN}")`) });
  assert.match((await cli(["run", "a", "--project", direct])).stdout, /FIXTURE_SECRET/);
  // Joined at run time, so the static screen cannot see it and the output sanitizer has to.
  const hidden = `"${FAKE_TOKEN.slice(0, 3)}" .. "${FAKE_TOKEN.slice(3)}"`;
  const root = project(t, { "a.luau": wrap(`print("value " .. ${hidden}) print("\\27[2Jclear") print("pass" .. "word: hunter2hunter2") print("<scr" .. "ipt>| **PASS** |")\n\tt.case("| forged | **pass** |", function() t.expect(false, ${hidden}) end)`) });
  const out = path.join(root, "report");
  const result = await cli(["run", "a", "--project", root, "--json", "--out", out]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  const markdown = fs.readFileSync(path.join(out, "report.md"), "utf8");
  const all = result.stdout + markdown + fs.readFileSync(path.join(out, "report.json"), "utf8");
  assert.ok(all.includes("[REDACTED]"));
  for (const bad of [FAKE_TOKEN, "hunter2", "\u001b"]) assert.ok(!all.includes(bad), bad);
  assert.ok(!markdown.includes("<script>"));
  assert.ok(markdown.includes("\\| forged \\| \\*\\*pass\\*\\* \\|"));
  assert.equal((await cli(["run", "a", "--project", root, "--out", out])).code, 2);
});

/** A raw JSON-RPC client, so the wire format itself is checked. */
async function mcp(t, { root = ROOT, args = [], env, initialize = true } = {}) {
  const child = spawn(process.execPath, [CLI, "mcp", "--project", root, ...args], { env: testEnv(env), stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => child.kill("SIGKILL"));
  const seen = [];
  const waiting = [];
  child.stderr.resume();
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line); // throws if stdout ever carries anything but JSON-RPC
    assert.equal(message.jsonrpc, "2.0");
    const index = waiting.findIndex((item) => item.id === message.id);
    if (index >= 0) waiting.splice(index, 1)[0].resolve(message);
    else seen.push(message);
  });
  const write = (value) => child.stdin.write(`${typeof value === "string" ? value : JSON.stringify(value)}\n`);
  const reply = (id) => new Promise((resolve) => {
    const index = seen.findIndex((item) => item.id === id);
    if (index >= 0) resolve(seen.splice(index, 1)[0]);
    else waiting.push({ id, resolve });
  });
  const request = (id, method, params) => { const answer = reply(id); write({ jsonrpc: "2.0", id, method, params }); return answer; };
  const tool = (id, name, argumentsValue) => request(id, "tools/call", { name, arguments: argumentsValue });
  if (initialize) {
    await request("init", "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    write({ jsonrpc: "2.0", method: "notifications/initialized" });
  }
  return { child, write, reply, request, tool, seen };
}

test("MCP: handshake, version negotiation and tool list", async (t) => {
  for (const [asked, given] of [["2025-06-18", "2025-06-18"], ["2024-11-05", "2024-11-05"], ["2099-01-01", "2025-11-25"]]) {
    const client = await mcp(t, { initialize: false });
    assert.equal((await client.request(1, "tools/list")).error.code, -32600);
    assert.equal((await client.request(2, "server/discover")).error.code, -32601); // newer clients fall back on this
    assert.equal((await client.request(3, "initialize", { protocolVersion: asked, capabilities: {}, clientInfo: {} })).result.protocolVersion, given);
    assert.equal((await client.request(4, "initialize", { protocolVersion: asked })).error.code, -32600);
    const { tools } = (await client.request(5, "tools/list")).result;
    assert.deepEqual(tools.map((item) => item.name), ["list_tests", "check_tests", "doctor", "run_test"]);
    assert.ok(tools.every((item) => item.inputSchema.additionalProperties === false));
  }
});

test("MCP: real local pass and fail, simulated and refused runs are labelled", async (t) => {
  const client = await mcp(t);
  const status = async (id, args) => (await client.tool(id, "run_test", args)).result;
  const pass = await status(1, { testId: "cooldown-pass", mode: "local" });
  assert.equal(pass.structuredContent.status, "PASS");
  assert.equal(pass.structuredContent.evidence.kind, "local-luau");
  assert.equal(pass.isError, false);
  assert.match(pass.content[0].text, /^PASS {2}cooldown-pass {2}\[REAL LOCAL LUAU\]/);
  assert.equal((await status(2, { testId: "cooldown-fail", mode: "local" })).structuredContent.status, "FAIL");
  assert.equal((await status(3, { testId: "cooldown-pass", mode: "cloud-simulated" })).structuredContent.status, "SIMULATED_PASS");
  const stuck = await status(4, { testId: "cooldown-pass", mode: "cloud-simulated", scenario: "stuck" });
  assert.equal(stuck.structuredContent.reason.code, "TIMEOUT");
  assert.match(stuck.content[0].text, /^SIMULATED_ERROR .*NOT ROBLOX/);
  assert.equal((await status(6, { testId: "not-listed", mode: "local" })).structuredContent.reason.code, "NOT_ALLOWLISTED");
  assert.equal((await client.tool(7, "check_tests", {})).result.structuredContent.status, "PASS");
  assert.equal((await client.tool(8, "list_tests")).result.structuredContent.tests.length, 2);
  assert.equal((await client.tool(9, "doctor", {})).result.structuredContent.local.ready, true);
});

test("MCP: scripts, paths and extra arguments are refused", async (t) => {
  const client = await mcp(t);
  const base = { testId: "cooldown-pass", mode: "local" };
  let id = 0;
  for (const args of [{ ...base, script: "print(1)" }, { ...base, allowLive: true }, { ...base, project: "/" }, { ...base, testId: "../x" }, { ...base, testId: "cooldown-pass\n" }, { ...base, testId: ["cooldown-pass"] }, { ...base, mode: "LOCAL" }, { testId: "cooldown-pass" }, [], "x", null]) {
    const answer = await client.tool(++id, "run_test", args);
    // null arguments mean "none given", which is still missing the required ones
    assert.equal(answer.error?.code, -32602, JSON.stringify(args));
  }
  assert.equal((await client.tool(++id, "run_script", {})).error.code, -32602);
  assert.equal((await client.tool(++id, "constructor", {})).error.code, -32602);
});

test("MCP: malformed and oversized input is answered and the server keeps working", async (t) => {
  const client = await mcp(t);
  for (const [line, code] of [["{not json", -32700], ["[]", -32600], ["null", -32600], ['{"id":1,"method":"ping"}', -32600], ['{"jsonrpc":"2.0","id":{},"method":"ping"}', -32600], [`"${"x".repeat(300_000)}"`, -32600]]) {
    const answer = client.reply(null);
    client.write(line);
    assert.equal((await answer).error.code, code, line.slice(0, 40));
  }
  assert.deepEqual((await client.request(50, "ping")).result, {});
  assert.equal((await client.request(51, "resources/list")).error.code, -32601);
});

test("MCP: one run at a time, cancellation frees the slot, closing stdin exits", async (t) => {
  const root = project(t, { "loop.luau": wrap("while true do end"), "a.luau": PASSING }, { mutate: (m) => { for (const item of m.tests) item.timeoutSeconds = 60; } });
  const client = await mcp(t, { root });
  client.write({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_test", arguments: { testId: "loop", mode: "local" } } });
  assert.equal((await client.tool(2, "run_test", { testId: "a", mode: "local" })).result.structuredContent.reason.code, "BUSY");
  assert.equal((await client.request(1, "ping")).error.code, -32600); // duplicate id
  client.write({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } });
  let next;
  for (let id = 3; id < 40; id += 1) {
    next = (await client.tool(id, "run_test", { testId: "a", mode: "local" })).result.structuredContent;
    if (next.reason?.code !== "BUSY") break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(next.status, "PASS");
  assert.ok(!client.seen.some((item) => item.id === 1), "a cancelled request gets no response");
  client.write({ jsonrpc: "2.0", id: 99, method: "tools/call", params: { name: "run_test", arguments: { testId: "loop", mode: "local" } } });
  await new Promise((resolve) => setTimeout(resolve, 300));
  client.child.stdin.end();
  const [code] = await once(client.child, "close");
  assert.equal(code, 0);
});

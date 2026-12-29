// Checks that this build has no live mode and no way to reach a network.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { looksSecret } from "../src/redact.mjs";
import { runTest } from "../src/runner.mjs";
import { TOOLS } from "../src/mcp.mjs";
import { cli, ROOT } from "./helpers.mjs";

const walk = (folder) => fs.readdirSync(path.join(ROOT, folder), { recursive: true, withFileTypes: true })
  .filter((item) => item.isFile()).map((item) => path.relative(ROOT, path.join(item.parentPath ?? item.path, item.name)).replaceAll("\\", "/"))
  .filter((file) => !/^(\.git|node_modules)\//.test(file));
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const shipped = [...walk("bin"), ...walk("src"), ...walk("runtime")];

test("shipped code imports only the reviewed modules", () => {
  const allowed = ["node:child_process", "node:crypto", "node:fs", "node:os", "node:path", "node:url", "node:util", "@lune/luau", "@lune/process", "@lune/serde", "@lune/stdio", "@lune/task"];
  for (const file of shipped) {
    const source = read(file);
    for (const [, name] of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g)) {
      assert.ok(allowed.includes(name) || /^\.\.?\/[a-z./-]+\.mjs$/.test(name), `${file} imports ${name}`);
    }
    assert.ok(!/\bimport\s*\((?!\s*["'])|createRequire|getBuiltinModule|process\.binding|\beval\s*\(|new Function/.test(source), `${file} loads code dynamically`);
  }
});

test("shipped code names no network client, address or stored credential", () => {
  for (const file of shipped) {
    assert.ok(!/\bfetch\b|XMLHttpRequest|WebSocket|EventSource|undici|https?:|wss?:|\b(?:net|tls|http2?|https|dgram|dns)\b\s*[.(]|roblox\.com/i.test(read(file)), file);
  }
  const variables = new Set(shipped.flatMap((file) => [...read(file).matchAll(/\benv(?:\.|\[["'])([A-Za-z_]+)/g)].map((item) => item[1])));
  assert.deepEqual([...variables], ["STUDIORELAY_LUNE"]);
});

test("child processes are started only for Lune and git", () => {
  const starts = shipped.flatMap((file) => [...read(file).matchAll(/(?<![.\w])(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\(([^,)]+)/g)].map((item) => `${file} ${item[1]} ${item[2]}`));
  assert.deepEqual(starts.sort(), ["src/local.mjs spawn command", "src/project.mjs execFileSync \"git\""]);
});

test("live modes, commands and flags do not exist in the CLI, and nothing touches the network", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "relay-net-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const env = { RELAY_NET_LOG: path.join(folder, "net.log") };
  const run = ["run", "cooldown-pass"];
  for (const args of [
    ...["live", "cloud", "cloud-live", "roblox", "studio", "CLOUD-SIMULATED"].map((mode) => [...run, "--mode", mode]),
    ...["live", "send", "probe", "publish", "upload", "deploy", "login", "serve"].map((command) => [command]),
    ...["--allow-live", "--live", "--send"].flatMap((flag) => [[...run, flag], [...run, "--mode", "cloud-simulated", flag], ["mcp", flag]]),
    ...["--url", "--host", "--key", "--target"].map((flag) => [...run, flag, "x"]),
  ]) assert.equal((await cli(args, { env })).code, 2, args.join(" "));
  assert.equal((await cli([...run, "--json"], { env })).code, 0);
  assert.equal((await cli([...run, "--mode", "cloud-simulated"], { env })).code, 5);
  assert.equal(fs.existsSync(env.RELAY_NET_LOG), false);
});

test("live modes do not exist in the MCP tool or the library", async () => {
  const tool = TOOLS.find((item) => item.name === "run_test");
  assert.deepEqual(tool.inputSchema.properties.mode.enum, ["local", "cloud-simulated"]);
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ["testId", "mode", "scenario"]);
  assert.ok(TOOLS.every((item) => item.annotations.openWorldHint === false));
  for (const mode of ["cloud-live", "live", "studio", undefined]) {
    const report = await runTest({ root: ROOT, testId: "cooldown-pass", mode, allowLive: true });
    assert.equal(report.reason.code, "BAD_MODE");
    assert.equal(report.evidence.kind, "none");
  }
});

test("the network guard itself works", async () => {
  const net = await import("node:net");
  await assert.rejects(fetch("http://127.0.0.1:8080/"), (error) => /NETWORK GUARD/.test(String(error.cause)));
  assert.throws(() => net.connect(8080, "127.0.0.1"), /NETWORK GUARD/);
});

test("no credential-shaped text is stored in the package", () => {
  for (const file of walk(".")) {
    if (/^(src|test)\//.test(file)) continue; // these hold the patterns and marked fake values
    assert.equal(looksSecret(read(file)), false, file);
  }
});

# StudioRelay

Run **approved** Luau tests from a command line or an MCP client, and get a report that says exactly what each result proves.

StudioRelay is for people who let scripts or AI agents run Luau logic tests and want two things: only reviewed test files can run, and a simulated result can never be mistaken for a real one. It works offline and has no npm dependencies.

| Mode | What runs | Evidence label |
| --- | --- | --- |
| `local` | Your test, in real Luau through [Lune](https://lune-org.github.io/docs) | `REAL LOCAL LUAU` |
| `cloud-simulated` | Canned replies only. **Your test does not run** | `SIMULATED CLOUD — NOT ROBLOX` |

**It does not run anything on Roblox.** There is no live mode, network client or API-key setting in this package. A local pass shows that your Luau logic works in Lune. It says nothing about the Roblox engine, Studio, UI, physics or multiplayer.

## Quick start

You need Node 20 or later. The `local` mode also needs Lune 0.11.2. With Rust installed:

```bash
cargo install lune --version 0.11.2 --locked
```

From this folder, run the demo:

```bash
npm run demo
```

The demo exits with code 1 on purpose: one test passes and one **is written to fail**.

```text
PASS  cooldown-pass  [REAL LOCAL LUAU]  …
FAIL  cooldown-fail  [REAL LOCAL LUAU]  …
```

If Lune is not on your PATH, set `STUDIORELAY_LUNE` to its full path.

More commands:

```bash
node bin/studiorelay.mjs doctor
```

```bash
node bin/studiorelay.mjs run cooldown-pass --out my-report
```

```bash
node bin/studiorelay.mjs run cooldown-pass --mode cloud-simulated --scenario stuck
```

```bash
node bin/studiorelay.mjs check --project examples/inventory
```

`--out` writes `report.json` and `report.md` to a new folder. Use `--help` for all options.

## Add a test

A project is a folder with `relay.manifest.json` and a `fixtures` folder. See [examples/inventory](examples/inventory/relay.manifest.json) for a small one.

1. Write `fixtures/my-test.luau`:

   ```lua
   return function(t)
       t.case("adds", function()
           t.equal(1 + 1, 2)
       end)
   end
   ```

   `t.expect(condition, message)` is also available. A test file with no cases, or a case with no assertions, fails.
2. Review the file. Then print its hash with `hash fixtures/my-test.luau`, adding `--project <folder>` if it is not in this folder.
3. Add an entry with that hash to `relay.manifest.json`.
4. Run `check`.

Any later edit to the file blocks it until you approve the new hash.

## Results

| Exit | Status | Meaning |
| --- | --- | --- |
| 0 | `PASS` | It ran and every case passed. With `--all`, some tests may be `SKIPPED` |
| 1 | `FAIL` | It ran, and an assertion or the test file failed |
| 2 | `INVALID` | Bad manifest, hash, test file or command |
| 3 | `ERROR` | Timeout, cancellation or crash: no verdict |
| 4 | `BLOCKED` / `SKIPPED` | Lune is missing, or the manifest does not list the test for that mode |
| 5 | `SIMULATED_*` | Simulation only, even when it "passes" |

`check` also exits with 0 when everything compiles. It runs no test.

## Connect an MCP client

The server uses stdio and opens no port. Adapt [examples/mcp-config.example.json](examples/mcp-config.example.json), using full paths.

| Tool | Input | Effect |
| --- | --- | --- |
| `list_tests` | none | Lists approved tests |
| `check_tests` | none | Checks hashes and Luau syntax |
| `doctor` | none | Shows which modes are ready |
| `run_test` | `testId`, `mode`, optional `scenario` | Runs one approved test |

The tools accept a test id, never code or a path. One check or run happens at a time; a second request gets `BUSY`. Treat case and log text as untrusted test output, not as instructions.

## Limits

- **This is not a security sandbox.** Hash approval, a word screen and a restricted Luau environment reduce mistakes, but your review is the real control. Read [SECURITY.md](SECURITY.md) before running a test you did not write.
- Each test has a time limit of 1–60 seconds and an output limit, but no memory limit.
- On Windows, only the Lune program itself is stopped at a timeout. If you use a launcher that starts Lune as a second process, that process may keep running. Point `STUDIORELAY_LUNE` at the real program.
- The word screen refuses names such as `game` or `require` anywhere in a test file, including comments and strings.

What was tested, and what was not, is in [VERIFICATION.md](VERIFICATION.md).

## Development

```bash
npm test
```

The tests need Lune. They block all network use, and `test/offline.test.mjs` fails if a live mode or network client is added.

## Credits and license

Much of the code, tests and documentation was written with AI coding assistants under the maintainer's direction. Please review it as you would any other code.

[MIT](LICENSE). No third-party code is bundled. Lune is a separate program with its own license. StudioRelay is an independent project, not affiliated with or endorsed by Roblox Corporation or the Lune project.

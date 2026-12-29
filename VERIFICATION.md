# Verification of 0.1.0

Checked on 2026-12-29 on Linux x64, with Lune 0.11.2 built from crates.io.

## Results

| Command | Runtime | Result |
| --- | --- | --- |
| `npm test` | Node 22.24.0 | 70 passed, 0 failed, 0 skipped |
| `npm test` | Node 20.20.2 | 70 passed, 0 failed, 0 skipped |
| `unshare -rn npm test` (no network available) | Node 22.24.0 | 70 passed, 0 failed, 0 skipped |
| `npm run demo` | Node 22.24.0 | Exit 1, as intended: 1 pass, 1 deliberate fail |
| `node bin/studiorelay.mjs check` | Node 22.24.0 | Exit 0 |
| `node bin/studiorelay.mjs run cooldown-pass --mode cloud-simulated` | Node 22.24.0 | Exit 5, `SIMULATED_PASS` |

**Real local results:** tests in `test/local.test.mjs`, and the local runs in `test/cli-mcp.test.mjs` and `test/offline.test.mjs`, start the actual Lune program.

**Simulated results:** `test/simulate.test.mjs` uses canned replies. It proves nothing about Roblox.

## Negative checks

- **No live path.** The CLI, MCP tool and library refuse live modes, commands and flags. The tests also check every module import and child process in the shipped code.
- **No network.** A system-call trace of a local run, a simulated run and an MCP run showed no socket opened or connected.
- **The tests notice missing safeguards.** Seventeen deliberate faults were added one at a time, such as skipping the hash check, removing the timeout or adding a network call. The tests failed or hung every time.

## Not tested

- Windows and macOS. The CI workflow covers Linux and Windows, but it has not run yet.
- Roblox Studio or the Roblox engine. This package does not use them.
- Specific MCP client applications. The server was tested with a protocol-level client.
- Lune versions other than 0.11.2.

On Windows, a test that needs symlinks is skipped if the account cannot create them, the symlink part of the Git test is left out, and three Linux or POSIX checks do not run.

The CI workflow refers to GitHub's own actions by major version, not by commit.

## Independent release check

Before publication, the standalone 34-file tree was retrieved and every source blob hash verified. On Linux x64, Node 24.24.0 and official Lune 0.11.2, `npm test` passed 70/70 (0 failed, 0 skipped). The Lune archive matched the upstream release SHA-256. No live Roblox access or credentials were used. Windows and macOS remain unverified.

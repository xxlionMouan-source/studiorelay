# Security policy

## No sandbox guarantee

StudioRelay runs Luau code on your computer. **It is not a sandbox and must not be used to run code you do not trust.** If you need to run untrusted code, use a disposable virtual machine or container.

These controls reduce mistakes. None is a guarantee:

| Control | What it does | What it does not do |
| --- | --- | --- |
| Hash approval | Refuses a test file that changed since you approved it | Judge whether the file is safe. Anyone who can edit the manifest can approve anything |
| Path checks | Refuse symlinks and paths outside `fixtures` | Protect against someone changing files while a run is in progress |
| Word screen | Refuses names linked to services, code loading or purchases | Detect names built at run time |
| Restricted environment | Gives the test no `require`, files, processes, network or environment variables | Protect against a flaw in Lune or Luau |
| Time and output limits | Stop long or noisy runs | Limit memory |
| Output masking | Hides common credential formats and your home and project paths | Recognize every secret. Check a report before sharing it |

Reports include your project's Git commit ID, if it has one, and your operating system type.

## Network and credentials

StudioRelay contains no network client and asks for no credentials. It starts two programs: Lune, and `git` to read the local commit. It uses the ones it finds on your PATH, or the Lune program you name in `STUDIORELAY_LUNE`, so those must be ones you trust. Your MCP client may send results to its own service.

## Report a problem

If this repository offers **Security → Report a vulnerability**, use it. Otherwise, open an issue that asks for a private contact, without details of the problem. Do not include credentials or private test files.

Only the latest version gets fixes. This is a small project with no promised response time.

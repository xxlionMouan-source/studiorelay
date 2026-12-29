/** Escapes untrusted text for a Markdown table cell or paragraph. */
const md = (value) => String(value ?? "—").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/([\\`*_[\]|#!~])/g, "\\$1").replace(/\s*\n\s*/g, " ");

export function toMarkdown(reports) {
  const out = ["# StudioRelay test report", "", "| Test | Mode | Status | Evidence |", "| --- | --- | --- | --- |"];
  for (const item of reports) out.push(`| ${md(item.test?.id ?? "not resolved")} | ${md(item.mode)} | **${md(item.status)}** | ${md(item.evidence.label)} |`);
  for (const item of reports) {
    out.push("", `## ${md(item.test?.title ?? "Unresolved test")}`, "", `**${md(item.status)}** · ${md(item.evidence.label)}`, "", `What this proves: ${md(item.evidence.proves)}`);
    if (item.reason) out.push("", `Reason: ${md(item.reason.message)} (${md(item.reason.code)})`);
    if (item.cases.length) {
      out.push("", "| Case | Result | Assertions | Detail |", "| --- | --- | --- | --- |");
      for (const test of item.cases) out.push(`| ${md(test.name)} | ${test.ok ? "pass" : "**fail**"} | ${test.assertions} | ${md(test.message ?? "")} |`);
    }
    if (item.logs.length) {
      out.push("", "Logs (sanitized, untrusted output):", "");
      for (const line of item.logs) out.push(`- ${md(line.level)}: ${md(line.message)}`);
    }
    const commit = item.source?.commit ? `${item.source.commit}${item.source.clean ? "" : " (with uncommitted changes)"}` : "not in git";
    out.push("", "| Provenance | |", "| --- | --- |",
      `| Run | ${md(item.runId)} |`, `| Started | ${md(item.startedAt)} (${item.durationMs} ms) |`,
      `| Fixture | ${md(item.test?.script)} |`, `| Fixture SHA-256 | ${md(item.test?.sha256)} |`,
      `| Manifest SHA-256 | ${md(item.test?.manifestSha256)} |`, `| Project commit | ${md(commit)} |`, `| StudioRelay version | ${md(item.tool.version)} |`,
      `| Runtime | Node ${md(item.environment.node)}, Lune ${md(item.environment.lune)}, ${md(item.environment.platform)} |`);
    if (item.simulation) out.push(`| Simulation | scenario ${md(item.simulation.scenario)}, ${item.simulation.replies} canned replies |`);
  }
  return `${out.join("\n")}\n`;
}

/** One line per field, so untrusted text cannot start a line that looks like a status. */
const oneLine = (value) => String(value).replace(/\s+/g, " ");

export function toText(reports) {
  const out = [];
  for (const item of reports) {
    out.push(`${item.status}  ${item.test?.id ?? "(unresolved test)"}  [${item.evidence.label}]  ${item.durationMs} ms`);
    for (const test of item.cases) out.push(`  ${test.ok ? "ok  " : "FAIL"} ${oneLine(test.name)}${test.message ? ` — ${oneLine(test.message)}` : ""}`);
    if (item.reason) out.push(`  ${oneLine(item.reason.code)}: ${oneLine(item.reason.message)}`);
    for (const line of item.logs) out.push(`  log ${oneLine(line.level)}: ${oneLine(line.message)}`);
  }
  return `${out.join("\n")}\n`;
}

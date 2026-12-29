// A canned cloud-task stand-in. Replies are plain data built in this file. There is no transport to
// swap out: this module opens no socket, takes no address or key, and never runs or forwards a fixture.
import { readResult } from "./compose.mjs";
import { blocked, failed } from "./errors.mjs";

export const SCENARIOS = [
  "success", "assertion-failure", "script-error", "target-mismatch", "unauthorized", "rate-limited",
  "server-error", "stuck", "remote-cancelled", "malformed",
];
export const SIM_TASK = "simulated/target-a/tasks/1";
const STATES = ["QUEUED", "PROCESSING", "CANCELLED", "COMPLETE", "FAILED"];
const MAX_POLLS = 40;
const MAX_POLL_FAILURES = 4;
const QUEUE_GRACE_MS = 60_000;

const task = (state, extra) => ({ status: 200, body: { task: SIM_TASK, state, ...extra } });

/** The canned replies for one scenario: one create reply, then poll replies. The last poll reply repeats. */
export function cannedReplies(scenario, nonce) {
  const replies = (...polls) => ({ create: task("QUEUED"), polls: [task("PROCESSING"), ...polls], logs: [{ level: "OUTPUT", message: "simulated log line" }] });
  const finished = (extra) => task("COMPLETE", { results: [{ protocol: 1, nonce, cases: [{ name: "canned case (fixture was not executed)", assertions: 1, ...extra }] }] });
  switch (scenario) {
    case "success": return replies(finished({ ok: true }));
    case "assertion-failure": return replies(finished({ ok: false, message: "canned failure" }));
    case "script-error": return replies(task("FAILED", { error: "simulated script error" }));
    case "target-mismatch": return replies({ status: 200, body: { task: "simulated/target-b/tasks/1", state: "COMPLETE" } });
    case "unauthorized": return { create: { status: 401 }, polls: [], logs: [] };
    case "rate-limited": return { create: { status: 429 }, polls: [], logs: [] };
    case "server-error": return { create: task("QUEUED"), polls: [{ status: 503 }], logs: [] };
    case "stuck": return replies();
    case "remote-cancelled": return replies(task("CANCELLED"));
    case "malformed": return replies(task("COMPLETE", { results: ["ok"] }));
    default: throw new TypeError("unknown scenario");
  }
}

function refuse(status, step) {
  if (status === 401 || status === 403) return blocked("AUTH_REJECTED", `The simulated service rejected the caller (status ${status}, ${step})`);
  if (status === 429) return failed("RATE_LIMITED", `The simulated service reported a rate limit (${step})`);
  return failed("SERVICE_ERROR", `The simulated service answered status ${status} (${step})`);
}

function checkTask(body) {
  if (!body || typeof body !== "object" || typeof body.task !== "string" || !STATES.includes(body.state)) {
    throw failed("MALFORMED_RESPONSE", "The simulated service returned a task in an unexpected format");
  }
  if (body.task !== SIM_TASK) throw blocked("TARGET_MISMATCH", "The simulated service answered for a different task");
  return body;
}

/** Replays plain-data replies on a virtual clock. `stats.replies` counts the replies consumed. */
export function replay({ create, polls, logs }, { nonce, timeoutSeconds, stats = { replies: 0 } }) {
  stats.replies += 1;
  if (create.status !== 200) throw refuse(create.status, "create task");
  let current = checkTask(create.body);
  let now = 0;
  let delay = 1000;
  let failures = 0;
  const deadline = timeoutSeconds * 1000 + QUEUE_GRACE_MS;
  for (let poll = 0; poll === 0 || current.state === "QUEUED" || current.state === "PROCESSING"; poll += 1) {
    if (poll >= MAX_POLLS || now + delay > deadline) throw failed("TIMEOUT", "The simulated task reached no final state in time");
    now += delay;
    delay = Math.min(delay * 2, 10_000);
    const reply = polls[Math.min(poll, polls.length - 1)];
    stats.replies += 1;
    if (reply.status === 200) {
      current = checkTask(reply.body);
      failures = 0;
      continue;
    }
    failures += 1;
    if ((reply.status !== 429 && reply.status < 500) || failures >= MAX_POLL_FAILURES) throw refuse(reply.status, "poll task");
  }
  const withLogs = (error) => Object.assign(error, { logs });
  if (current.state === "CANCELLED") throw withLogs(failed("REMOTE_CANCELLED", "The simulated service reported the task as cancelled"));
  if (current.state === "FAILED") throw withLogs(failed("REMOTE_FAILED", `The simulated task failed: ${String(current.error)}`));
  if (!Array.isArray(current.results) || current.results.length !== 1) throw withLogs(failed("MALFORMED_RESULT", "The simulated task did not return exactly one result"));
  try {
    return { ...readResult(current.results[0], { nonce }), logs };
  } catch (error) {
    throw withLogs(error);
  }
}

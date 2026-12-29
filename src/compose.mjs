import { failed } from "./errors.mjs";

const PROTOCOL = 1;

/**
 * Wraps an approved fixture in the harness. The fixture is compiled on its own first (see local.mjs),
 * so it is a complete Luau block and cannot close the wrapper early. The names set to nil here are a
 * second layer: runtime/lune-host.luau already gives the fixture an allowlisted environment.
 */
export function compose(source, { nonce }) {
  if (!/^[0-9a-f]{32}$/.test(nonce)) throw new TypeError("bad nonce");
  return `local __relay_fixture
do
	local game, Game, workspace, Workspace, script, plugin, _G, shared = nil
	local require, getfenv, setfenv, loadstring, debug, settings, UserSettings, newproxy = nil
	__relay_fixture = function()
${source}
	end
end
-- Harness. Library functions are captured before any fixture code runs.
local pcall, error, type, tostring, tonumber = pcall, error, type, tostring, tonumber
local sub, insert = string.sub, table.insert
local result = { protocol = ${PROTOCOL}, nonce = "${nonce}", cases = {} }
local current, sealed, seen = nil, false, {}
local function clip(value) return sub(tostring(value), 1, 500) end
local function reject(message)
	if current then current.message = current.message or clip(message) end
	error(message, 0)
end
local t = {}
function t.expect(condition, message)
	if not current then error("t.expect must be called inside t.case", 0) end
	current.assertions += 1
	if not condition then reject(message or "expectation failed") end
end
function t.equal(actual, expected, message)
	t.expect(actual == expected, (message and tostring(message) .. ": " or "") .. "expected " .. tostring(expected) .. ", got " .. tostring(actual))
end
function t.case(name, body)
	if sealed or current then error("t.case cannot be nested or called after the fixture returns", 0) end
	if type(name) ~= "string" or name == "" or #name > 120 or seen[name] then error("t.case needs a unique name of 1 to 120 characters", 0) end
	if #result.cases >= 200 then error("a fixture may define at most 200 cases", 0) end
	seen[name] = true
	local case = { name = name, assertions = 0 }
	insert(result.cases, case)
	current = case
	local ok, problem = pcall(body)
	current = nil
	if not ok and not case.message then case.message = clip(problem) end
	if ok and not case.message and case.assertions == 0 then case.message = "case made no assertions" end
	case.ok = case.message == nil
end
local ok, problem = pcall(function()
	local run = __relay_fixture()
	if type(run) ~= "function" then error("fixture must return function(t)", 0) end
	run(t)
end)
sealed = true
if not ok then result.fixtureError = clip(problem) end
return result
`;
}

/** Accepts only a complete result from this exact run. Anything else is an ERROR, never a pass. */
export function readResult(value, { nonce }) {
  const bad = (why) => failed("MALFORMED_RESULT", `The runtime returned an unusable result: ${why}`);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw bad("not an object");
  if (value.protocol !== PROTOCOL) throw bad("wrong protocol");
  if (value.nonce !== nonce) throw bad("it does not belong to this run");
  if (value.fixtureError !== undefined && typeof value.fixtureError !== "string") throw bad("bad fixtureError");
  // An empty Luau table can serialize as either [] or {}.
  const list = Array.isArray(value.cases) ? value.cases
    : value.cases && typeof value.cases === "object" && !Object.keys(value.cases).length ? [] : null;
  if (!list || list.length > 200) throw bad("bad cases list");
  const names = new Set();
  const cases = list.map((item) => {
    if (!item || typeof item.name !== "string" || !item.name || names.has(item.name) || typeof item.ok !== "boolean" ||
        !Number.isInteger(item.assertions) || item.assertions < 0 ||
        (item.message !== undefined && typeof item.message !== "string") ||
        (item.ok && (item.assertions === 0 || item.message !== undefined))) throw bad("bad case entry");
    names.add(item.name);
    return { name: item.name, ok: item.ok, assertions: item.assertions, ...(item.message !== undefined && { message: item.message }) };
  });
  const passed = value.fixtureError === undefined && cases.length > 0 && cases.every((item) => item.ok);
  let reason = null;
  if (value.fixtureError !== undefined) reason = { code: "FIXTURE_ERROR", message: value.fixtureError };
  else if (!cases.length) reason = { code: "NO_CASES", message: "The fixture ran but defined no cases" };
  else if (!passed) reason = { code: "ASSERTION_FAILED", message: `${cases.filter((item) => !item.ok).length} of ${cases.length} cases failed` };
  return { status: passed ? "PASS" : "FAIL", cases, reason };
}

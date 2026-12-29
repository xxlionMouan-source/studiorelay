-- Runs one composed fixture from stdin. The fixture never receives Lune's require, so it has no
-- filesystem, network, process or stdio access. Only this file writes to stdout.
local luau = require("@lune/luau")
local process = require("@lune/process")
local serde = require("@lune/serde")
local stdio = require("@lune/stdio")
local task = require("@lune/task")

local source = stdio.readToEnd()
local compiled, problem = pcall(luau.compile, source)

local function clean(value)
	-- Lune appends its own stack trace, which only adds host paths.
	local text = string.split(tostring(value), "\n[Stack Begin]")[1]
	return string.sub((string.gsub(text, "^<?LuaError%(\n?", "")), 1, 500)
end
local function emit(payload)
	stdio.write("\nSTUDIORELAY " .. serde.encode("json", payload) .. "\n")
	process.exit(0)
end

if process.args[1] == "compile" then
	emit({ compiled = compiled, problem = if compiled then nil else clean(problem) })
end

local logs, dropped = {}, 0
local function record(level)
	return function(...)
		if #logs >= 200 then
			dropped += 1
			return
		end
		local parts = {}
		for index = 1, select("#", ...) do
			parts[index] = string.sub(tostring((select(index, ...))), 1, 1000)
		end
		table.insert(logs, { level = level, message = string.sub(table.concat(parts, " "), 1, 1000) })
	end
end

local environment = {
	assert = assert, error = error, getmetatable = getmetatable, ipairs = ipairs, next = next, pairs = pairs,
	pcall = pcall, rawequal = rawequal, rawget = rawget, rawlen = rawlen, rawset = rawset, select = select,
	setmetatable = setmetatable, tonumber = tonumber, tostring = tostring, type = type, typeof = typeof,
	unpack = unpack, xpcall = xpcall, _VERSION = _VERSION,
	bit32 = bit32, buffer = buffer, coroutine = coroutine, math = math, string = string, table = table, utf8 = utf8,
	os = table.freeze({ clock = os.clock, time = os.time, date = os.date }),
	task = table.freeze({ wait = task.wait, spawn = task.spawn, defer = task.defer, delay = task.delay, cancel = task.cancel }),
	print = record("OUTPUT"), warn = record("WARNING"),
}

local loaded, chunk = pcall(luau.load, source, { debugName = "fixture", environment = environment, injectGlobals = false })
if not loaded then
	emit({ problem = clean(chunk), logs = logs, dropped = dropped })
end
local ran, result = pcall(chunk)
emit({ result = if ran then result else nil, problem = if ran then nil else clean(result), logs = logs, dropped = dropped })

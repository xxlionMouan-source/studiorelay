-- Synthetic example that FAILS on purpose: a refused attempt wrongly restarts the cooldown.
local function tryUse(state, now)
	local allowed = state.last == nil or now - state.last >= 5
	state.last = now -- the bug: this should only happen when allowed
	return allowed
end

return function(t)
	t.case("first use is allowed", function()
		t.equal(tryUse({}, 0), true)
	end)
	t.case("a refused attempt does not extend the cooldown", function()
		local state = {}
		tryUse(state, 0)
		tryUse(state, 4)
		t.equal(tryUse(state, 5), true, "use at 5s")
	end)
end

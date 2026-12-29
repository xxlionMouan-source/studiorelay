-- Synthetic example: a server-side ability cooldown that works.
local Cooldown = {}
Cooldown.__index = Cooldown

function Cooldown.new(seconds)
	return setmetatable({ seconds = seconds, last = {} }, Cooldown)
end

function Cooldown:tryUse(player, now)
	local last = self.last[player]
	if last and now - last < self.seconds then
		return false
	end
	self.last[player] = now
	return true
end

return function(t)
	t.case("first use is allowed", function()
		t.equal(Cooldown.new(5):tryUse("player-a", 0), true)
	end)
	t.case("early reuse is refused", function()
		local cooldown = Cooldown.new(5)
		cooldown:tryUse("player-a", 0)
		t.equal(cooldown:tryUse("player-a", 4.99), false)
		t.equal(cooldown:tryUse("player-a", 5), true)
	end)
	t.case("players do not share a cooldown", function()
		local cooldown = Cooldown.new(5)
		cooldown:tryUse("player-a", 0)
		t.equal(cooldown:tryUse("player-b", 0), true)
	end)
	print("cooldown fixture finished")
end

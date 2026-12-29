-- Synthetic example: adding items to a stack with a maximum size.
local function add(stack, amount, limit)
	local accepted = math.min(amount, limit - stack.count)
	stack.count += accepted
	return amount - accepted
end

return function(t)
	t.case("items fit in the stack", function()
		local stack = { count = 0 }
		t.equal(add(stack, 5, 10), 0, "left over")
		t.equal(stack.count, 5)
	end)
	t.case("overflow is returned, not lost", function()
		local stack = { count = 8 }
		t.equal(add(stack, 5, 10), 3, "left over")
		t.equal(stack.count, 10)
	end)
end

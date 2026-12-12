local colors = require("colors")
local icons = require("icons")
local ui = require("ui")

sbar.add("event", "aerospace_workspace_change")
sbar.add("event", "aerospace_monitor_change")

local spaces = {}

-- The workspace's number is not shown (the keys are the bottom row, not digits): the pill shows only its app icons.
-- An empty workspace shows this mark, or its key when it is the focused one.
local EMPTY_MARK = "•"

-- The key that switches to workspace 1, 2, ... (alt-<key>). Keep in step with workspaceKeys in modules/aerospace.nix.
local WORKSPACE_KEYS = { "z", "x", "c", "v", "b", "n", "m", ",", ".", "/" }

-- The mark and the keys are drawn at a fixed width, centered, so the pill keeps its size whichever is shown.
-- sketchybar centers on the ink width but draws from the glyph's origin, which leaves letters off center;
-- with typographical_width it centers on the advance instead (the same for every glyph of this monospace font).
-- With a width set, sketchybar ignores the padding: 19 puts 6px (PILL_PADDING) on both sides of the 8px advance
-- (the empty label adds 1px on the right).
local EMPTY_ICON_WIDTH = 19

local PILL_PADDING = 6
local PILL_GAP = 6

-- The margin from the bracket's edge to the pills, on every side.
-- The bracket's extent includes item padding, so the outer padding of the first and last pills makes the side margins.
local PILL_MARGIN = 5
local ITEM_PADDING = PILL_GAP / 2
local PILL_HEIGHT = colors.bracket.height - 2 * PILL_MARGIN

-- Tray popup windows. AeroSpace has no option to ignore a window, so it tracks them (as floating, see modules/aerospace.nix).
-- Leave them out of the workspace's app icons so that showing the popup does not add an icon.
local IGNORED_BUNDLE_IDS = {
	["com.zmk-battery-center.app"] = true,
}

local IGNORED_APP_NAMES = {
	["wezterm-gui"] = true,
}

local function refresh_space(sid, is_focused)
	local space = spaces[sid]
	if space == nil then
		return
	end

	sbar.exec(
		"aerospace list-windows --workspace " .. sid .. " --format '%{app-bundle-id}|%{app-name}'",
		function(windows)
			local strip = {}
			for line in (windows or ""):gmatch("[^\r\n]+") do
				local bundle_id, app = line:match("^([^|]*)|(.*)$")
				if app ~= nil and not IGNORED_BUNDLE_IDS[bundle_id] and not IGNORED_APP_NAMES[app] then
					table.insert(strip, icons.app(app))
				end
			end

			if #strip == 0 then
				space:set({
					drawing = true,
					icon = { drawing = true, string = is_focused and WORKSPACE_KEYS[tonumber(sid)] or EMPTY_MARK },
					label = { string = "", padding_left = 0, padding_right = 0 },
				})
				return
			end

			space:set({
				drawing = true,
				icon = { drawing = false },
				label = { string = table.concat(strip), padding_left = PILL_PADDING, padding_right = PILL_PADDING },
			})
		end
	)
end

local function highlight(sid, focused_sid)
	local space = spaces[sid]
	if space == nil then
		return
	end

	if sid == focused_sid then
		space:set({
			icon = { color = colors.space.fg_focused },
			label = { color = colors.space.fg_focused },
			background = { drawing = true },
		})
	else
		space:set({
			icon = { color = colors.space.fg },
			label = { color = colors.space.fg },
			background = { drawing = false },
		})
	end
end

-- Start hidden until the first refresh_space sets the pill's content.
local function add_space(sid)
	local index = tonumber(sid)
	local space = ui.add_item("space." .. sid, "left", {
		drawing = false,
		padding_left = index == 1 and PILL_MARGIN or ITEM_PADDING,
		padding_right = index == #WORKSPACE_KEYS and PILL_MARGIN or ITEM_PADDING,
		icon = {
			string = EMPTY_MARK,
			padding_left = PILL_PADDING,
			padding_right = PILL_PADDING,
			width = EMPTY_ICON_WIDTH,
			align = "center",
			font = { typographical_width = true },
		},
		label = {
			font = "sketchybar-app-font:Regular:16.0",
			padding_left = 0,
			padding_right = 0,
			y_offset = 0,
		},
		background = {
			drawing = false,
			color = colors.space.bg_focused,
			corner_radius = 5,
			height = PILL_HEIGHT,
		},
	})

	spaces[sid] = space

	space:subscribe("mouse.clicked", function()
		sbar.exec("aerospace workspace " .. sid)
	end)

	return space
end

local function on_workspace_change(env)
	if env.FOCUSED_WORKSPACE then
		highlight(env.FOCUSED_WORKSPACE, env.FOCUSED_WORKSPACE)
		refresh_space(env.FOCUSED_WORKSPACE, true)
	end
	if env.PREV_WORKSPACE then
		highlight(env.PREV_WORKSPACE, env.FOCUSED_WORKSPACE)
		refresh_space(env.PREV_WORKSPACE, false)
	end
end

local function on_monitor_change(env)
	if env.FOCUSED_WORKSPACE and env.TARGET_MONITOR and spaces[env.FOCUSED_WORKSPACE] then
		spaces[env.FOCUSED_WORKSPACE]:set({ display = env.TARGET_MONITOR })
	end
end

local members = {}
for i = 1, #WORKSPACE_KEYS do
	local sid = tostring(i)
	table.insert(members, 1, add_space(sid))
end

ui.add_bracket("space.bracket", members)

-- Do not call the callback if the name could not be obtained
local function with_focused(callback)
	sbar.exec("aerospace list-workspaces --focused", function(focused)
		focused = focused and focused:match("%S+")
		if focused == nil then
			return
		end
		callback(focused)
	end)
end

-- Subscribe once on this hidden item, not on each space item.
-- The handler does the same thing for every item (it looks at all workspaces), so subscribing per item
-- would stack up as many aerospace queries as there are items for a single event.
local watcher = ui.add_item("aerospace.watcher", "left", { drawing = false })
watcher:subscribe("aerospace_workspace_change", on_workspace_change)
watcher:subscribe("aerospace_monitor_change", on_monitor_change)
watcher:subscribe("front_app_switched", function()
	with_focused(function(focused)
		refresh_space(focused, true)
	end)
end)

with_focused(function(focused)
	for sid, _ in pairs(spaces) do
		highlight(sid, focused)
		refresh_space(sid, sid == focused)
	end
end)

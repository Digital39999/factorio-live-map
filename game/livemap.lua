-- Live map game script. Lives inside the save, so players install nothing.
-- Every command is read-only and answers only the server console / RCON.
local M = {}
local SKIP = {}
for _, t in pairs{"character","unit","spider-unit","spider-leg","segment","segmented-unit","car","spider-vehicle","locomotive",
  "cargo-wagon","fluid-wagon","artillery-wagon","infinity-cargo-wagon","item-entity","particle-source","tile-ghost",
  "projectile","beam","stream","fire","smoke","smoke-with-trigger","explosion","sticker","construction-robot","logistic-robot",
  "combat-robot","capture-robot","highlight-box","item-request-proxy","deconstructible-tile-proxy","speech-bubble","arrow",
  "rocket-silo-rocket","rocket-silo-rocket-shadow","cargo-pod","asteroid","fish","corpse","character-corpse","rail-remnants",
  "artillery-projectile","artillery-flare","temporary-container","flying-text","lightning","leaf-particle"} do SKIP[t] = true end

local function store()
  local m = storage.livemap
  if not m then m = {dirty = {}}; storage.livemap = m end
  if not m.cars then      -- once: later ones are added when they are built
    m.cars, m.seen = {}, {}
    for _, s in pairs(game.surfaces) do
      for _, e in pairs(s.find_entities_filtered{type = {"car", "spider-vehicle"}}) do m.cars[e.unit_number] = e end
      for c in s.get_chunks() do if game.forces.player.is_chunk_charted(s, c) then m.seen[s.index .. ":" .. c.x .. ":" .. c.y] = true end end
    end
  end
  return m
end
-- 1 = buildings changed, 2 = the ground too
local function mark(surface, x, y, all)
  local d, k = store().dirty, surface.index .. ":" .. math.floor(x / 32) .. ":" .. math.floor(y / 32)
  if all or not d[k] then d[k] = all and 2 or 1 end
end
-- neighbours change shape too (belts, pipes, walls), so mark one tile around
local function mark_entity(e)
  if not (e and e.valid) then return end
  local s, b = e.surface, e.bounding_box
  mark(s, b.left_top.x - 1, b.left_top.y - 1); mark(s, b.right_bottom.x + 1, b.left_top.y - 1)
  mark(s, b.left_top.x - 1, b.right_bottom.y + 1); mark(s, b.right_bottom.x + 1, b.right_bottom.y + 1)
end
local function on_entity(ev)
  local e = ev.entity or ev.destination
  if e and e.valid and (e.type == "car" or e.type == "spider-vehicle") then store().cars[e.unit_number] = e; return end
  mark_entity(e)
  if e and e.valid and e.type == "electric-pole" then
    local ok, c = pcall(function() return e.get_wire_connector(defines.wire_connector_id.pole_copper, true).connections end)
    if ok then for _, w in pairs(c) do mark_entity(w.target.owner) end end
  end
end
local function on_tiles(ev)
  local s = game.surfaces[ev.surface_index]
  if s then for _, t in pairs(ev.tiles) do mark(s, t.position.x, t.position.y, true) end end
end
local function on_chart(ev)
  local s = ev.surface_index and game.surfaces[ev.surface_index]
  if not s then return end
  local seen, k = store().seen, s.index .. ":" .. ev.position.x .. ":" .. ev.position.y      -- radars chart the same land over and over
  if not seen[k] then seen[k] = true; mark(s, ev.position.x * 32, ev.position.y * 32, true) end
end

M.events = {}
local function on(names, fn)
  for _, n in pairs(names) do local id = defines.events[n]; if id then M.events[id] = fn end end
end
-- what happened lately: chat, people coming and going, research, losses. The newest 80 are kept in the save
local function note(kind, who, text, s, x, y)
  local m = store(); m.log, m.logged = m.log or {}, (m.logged or 0) + 1
  m.log[#m.log + 1] = {i = m.logged, t = game.tick, k = kind, w = who, d = text, s = s, x = x, y = y}
  if #m.log > 80 then table.remove(m.log, 1) end
end
local function named(ev) local p = ev.player_index and game.get_player(ev.player_index); return p and p.name or nil end
on({"on_built_entity","on_robot_built_entity","on_space_platform_built_entity","script_raised_built","script_raised_revive",
  "on_player_mined_entity","on_robot_mined_entity","on_space_platform_mined_entity","script_raised_destroy",
  "on_player_rotated_entity","on_player_flipped_entity","on_resource_depleted","on_entity_cloned","on_tower_planted_seed",
  "on_tower_mined_plant","on_biter_base_built"}, on_entity)
on({"on_player_built_tile","on_robot_built_tile","on_space_platform_built_tile","on_player_mined_tile","on_robot_mined_tile",
  "on_space_platform_mined_tile","script_raised_set_tiles"}, on_tiles)
on({"on_chunk_charted"}, on_chart)
on({"on_entity_died"}, function(ev)
  on_entity(ev); local e = ev.entity
  if e.valid and e.force.name == "player" and e.type ~= "character" and not SKIP[e.type] then
    local l = store().log; l = l and l[#l]      -- a whole wall going down is one line, not two hundred
    if l and l.k == "lost" and l.w == e.name and l.s == e.surface_index and game.tick - l.t < 1800 then l.n, l.t = (l.n or 1) + 1, game.tick; store().logged = store().logged + 1; l.i = store().logged
    else note("lost", e.name, nil, e.surface_index, math.floor(e.position.x), math.floor(e.position.y)) end
  end
end)
on({"on_console_chat"}, function(ev) if ev.message then note("chat", named(ev), string.sub(ev.message, 1, 300)) end end)
on({"on_player_joined_game"}, function(ev) note("join", named(ev)) end)
on({"on_player_left_game"}, function(ev) note("left", named(ev)) end)
on({"on_player_died"}, function(ev)
  local p, c = game.get_player(ev.player_index), ev.cause
  if p then note("died", p.name, c and c.valid and c.name or nil, p.physical_surface_index, math.floor(p.physical_position.x), math.floor(p.physical_position.y)) end
end)
on({"on_research_finished"}, function(ev) if not ev.by_script and ev.research.force.name == "player" then note("research", nil, ev.research.name) end end)
on({"on_rocket_launched"}, function(ev) local e = ev.rocket_silo; if e and e.valid then note("rocket", nil, nil, e.surface_index, math.floor(e.position.x), math.floor(e.position.y)) end end)
on({"on_achievement_gained"}, function(ev) note("achievement", named(ev), type(ev.achievement) == "string" and ev.achievement or ev.achievement.name) end)

-- The settings window, opened in the game with /livemap by an admin: what visitors of the map may see
local PARTS = {{"players", "Players"}, {"chat", "Chat (anyone who can open the map reads it)"}, {"log", "Events: losses, research, people joining"}, {"alerts", "Alerts"}, {"enemies", "Enemies"}, {"robots", "Robots"}, {"trains", "Trains and schedules"},
  {"platforms", "Space platforms"}, {"tags", "Map tags and station names"}, {"alt", "Alt mode"}, {"circuit", "Circuit wires and signals"}, {"entity", "Clicking a building for its status and contents"}, {"networks", "Robot network contents"},
  {"production", "Production and kill statistics"}, {"power", "Electric network"}, {"research", "Technologies"}, {"pollution", "Pollution"}, {"cover", "Turret and robot coverage"}, {"search", "Search"}, {"drawn", "What mods draw, like the lights of disco labs"}, {"stats", "Numbers in the corners"}}
local function allowed(k) local v = (store().set or {})[k]; if v == nil then return k ~= "chat" end; return v end
local function settings(p)
  local g = p.gui.screen; if g.livemap_config then g.livemap_config.destroy(); p.opened = nil; return end
  local w = g.add{type = "frame", name = "livemap_config", direction = "vertical"}
  local bar = w.add{type = "flow", direction = "horizontal"}; bar.drag_target = w
  bar.add{type = "label", caption = "Live map", style = "frame_title", ignored_by_interaction = true}
  local d = bar.add{type = "empty-widget", style = "draggable_space_header", ignored_by_interaction = true}; d.style.horizontally_stretchable, d.style.height = true, 24
  bar.add{type = "sprite-button", name = "livemap_close", sprite = "utility/close", style = "frame_action_button"}
  local l = w.add{type = "frame", style = "inside_shallow_frame_with_padding", direction = "vertical"}
  l.add{type = "label", caption = "What visitors of the web map can see. Off means it is not asked from the game at all."}
  for _, q in pairs(PARTS) do l.add{type = "checkbox", name = "livemap_set_" .. q[1], caption = q[2], state = allowed(q[1])} end
  w.auto_center = true; p.opened = w
end
on({"on_gui_checked_state_changed"}, function(ev)
  local k = ev.element and ev.element.valid and ev.element.name:match("^livemap_set_(%l+)$"); local p = game.get_player(ev.player_index)
  if k and p and p.admin then local m = store(); m.set, m.rev = m.set or {}, (m.rev or 0) + 1; m.set[k] = ev.element.state end
end)
local function shut(ev) if ev.element and ev.element.valid and (ev.element.name == "livemap_config" or ev.element.name == "livemap_close") then local w = game.get_player(ev.player_index).gui.screen.livemap_config; if w then w.destroy() end end end
on({"on_gui_click"}, function(ev) if ev.element and ev.element.valid and ev.element.name == "livemap_close" then shut(ev) end end)
on({"on_gui_closed"}, shut)

-- Packs an answer as JSON. The game's own helpers.table_to_json gives the same but takes many times longer,
-- it was most of what the map cost the game.
local ESC = {['"'] = '\\"', ["\\"] = "\\\\", ["\n"] = "\\n", ["\r"] = "\\r", ["\t"] = "\\t"}
local function esc(c) return ESC[c] or string.format("\\u%04x", c:byte()) end
local function pack(v)
  local out, n, fmt, floor, huge = {}, 0, string.format, math.floor, math.huge
  local function put(v)
    local t = type(v); n = n + 1
    if t == "number" then out[n] = v ~= v and "null" or (v == huge or v == -huge) and "1e308" or v == floor(v) and v < 1e15 and v > -1e15 and fmt("%d", v) or fmt("%.14g", v)
    elseif t == "string" then out[n] = '"' .. v:gsub('[%c"\\]', esc) .. '"'
    elseif t == "table" then
      local size, len = 0, #v; for _ in pairs(v) do size = size + 1 end
      if size == 0 then out[n] = "{}"
      elseif size == len then
        local plain = true; for i = 1, len do local w = v[i]; if type(w) ~= "number" or w ~= w or w >= 1e14 or w <= -1e14 then plain = false; break end end
        if plain then out[n] = "[" .. table.concat(v, ",") .. "]"; return end
        out[n] = "["; for i = 1, len do if i > 1 then n = n + 1; out[n] = "," end; put(v[i]) end
        n = n + 1; out[n] = "]"
      else
        out[n] = "{"; local first = true
        for k, w in pairs(v) do n = n + 1; out[n] = (first and '"' or ',"') .. tostring(k):gsub('[%c"\\]', esc) .. '":'; first = false; put(w) end
        n = n + 1; out[n] = "}"
      end
    elseif t == "boolean" then out[n] = v and "true" or "false" else out[n] = "null" end
  end
  put(v); return table.concat(out)
end
local function reply(v) rcon.print(pack(v)) end
local function try(f, ...) local ok, v = pcall(f, ...); if ok then return v end end
local function r2(v) return math.floor(v * 100 + 0.5) / 100 end

-- which sides something is joined on: bits up 1, right 2, down 4, left 8
local function side(dx, dy)
  if math.abs(dx) > math.abs(dy) then return dx > 0 and 2 or 8 end
  return dy > 0 and 4 or 1
end
local function pipe_mask(e)
  local bits, p = 0, e.position
  for i = 1, e.fluids_count do
    for _, c in pairs(e.get_fluid_box_pipe_connections(i) or {}) do
      if c.target then bits = bit32.bor(bits, side(c.target_position.x - p.x, c.target_position.y - p.y)) end
    end
  end
  return bits
end
local function near_mask(e, types)
  local bits, p = 0, e.position
  for i, d in pairs{{0,-1},{1,0},{0,1},{-1,0}} do
    if e.surface.count_entities_filtered{position = {p.x + d[1], p.y + d[2]}, type = types, limit = 1} > 0 then bits = bits + 2 ^ (i - 1) end
  end
  return bits
end

local EXTRA = {
  ["transport-belt"] = function(e) local s = e.belt_shape; return s == "left" and 1 or s == "right" and 2 or 0 end,
  ["underground-belt"] = function(e) return e.belt_to_ground_type == "input" and 0 or 1 end,
  ["loader"] = function(e) return e.loader_type == "input" and 0 or 1 end,
  ["loader-1x1"] = function(e) return e.loader_type == "input" and 0 or 1 end,
  ["pipe"] = pipe_mask, ["infinity-pipe"] = pipe_mask,
  ["heat-pipe"] = function(e) return near_mask(e, {"heat-pipe","reactor","boiler","heat-interface"}) end,
  ["wall"] = function(e) return near_mask(e, {"wall","gate"}) end,
  ["resource"] = function(e) return e.amount end,
  ["cliff"] = function(e) return e.cliff_orientation end,
  ["tree"] = function(e) return e.graphics_variation + 100 * (e.tree_color_index or 0) end,
  ["plant"] = function(e) return e.graphics_variation end,
  ["simple-entity"] = function(e) return e.graphics_variation end,
  ["simple-entity-with-owner"] = function(e) return e.graphics_variation end,
  ["simple-entity-with-force"] = function(e) return e.graphics_variation end,
}

-- poles always report direction 0; the game turns the picture to face along the wires, in 4 steps
-- colour of a building: its own, or else the player who built it. A positive number is a player, a negative one is in the chunk's list
local TINT = {}
for _, t in pairs{"ammo-turret","electric-turret","fluid-turret","artillery-turret","turret","train-stop","land-mine","radar","roboport","rocket-silo",
  "simple-entity-with-owner","simple-entity-with-force","logistic-container","container","gate","lab"} do TINT[t] = true end
local function paint(e, list)
  local c = try(function() return e.color end)
  if c then list[#list + 1] = {r2(c.r), r2(c.g), r2(c.b)}; return -#list end
  local u = try(function() return e.last_user end)
  return u and u.index or 0
end
local function wires(e) return try(function() return e.get_wire_connector(defines.wire_connector_id.pole_copper, true).connections end) or {} end
local function pole_turn(e)
  local a, b, p = 0, 0, e.position
  for _, c in pairs(wires(e)) do
    local q = c.target.owner.position; local g = 2 * math.atan2(q.x - p.x, p.y - q.y)
    a, b = a + math.cos(g), b + math.sin(g)
  end
  if a == 0 and b == 0 then return 0 end
  return math.floor(math.atan2(b, a) / 2 / (math.pi / 4) + 0.5) % 4 * 2
end

-- part: nothing = the whole chunk, 0-7 = four rows of ground, 8-23 = the buildings of one 8 x 8 square, 24-39 = its decorations.
-- Small on purpose: everybody's game stands still while a command runs
local function chunk(surface, cx, cy, part)
  local out = {x = cx, y = cy, n = {}, t = {}, e = {}, d = {}, w = {}, c = {}}
  if not game.forces.player.is_chunk_charted(surface, {cx, cy}) then out.hidden = true; return out end
  local ids, names = {}, out.n
  local function id(n) local i = ids[n]; if not i then i = #names; names[i + 1] = n; ids[n] = i end; return i end
  local ox, oy, last, run, t = cx * 32, cy * 32, nil, 0, out.t
  local get = surface.get_tile
  local y1, y2 = oy, oy + 31
  if part then y1 = oy + part * 4; y2 = part < 8 and y1 + 3 or y1 - 1 end
  for y = y1, y2 do for x = ox, ox + 31 do
    local n = get(x, y).name
    if n == last then run = run + 1 else
      if last then t[#t + 1] = id(last); t[#t + 1] = run end
      last, run = n, 1
    end
  end end
  if last then t[#t + 1] = id(last); t[#t + 1] = run end
  local ax, ay, size = ox, oy, 32
  if part then ax, ay, size = ox + part % 4 * 8, oy + math.floor(part % 16 / 4) * 8, 8 end
  if not part or part > 7 and part < 24 then for _, e in pairs(surface.find_entities_filtered{area = {{ax, ay}, {ax + size, ay + size}}}) do
    local ty, ghost = e.type, false
    if ty == "entity-ghost" then ty, ghost = e.ghost_type, true end
    if not SKIP[ty] then
      local p = e.position
      if p.x >= ax and p.x < ax + size and p.y >= ay and p.y < ay + size then
        local f, turn = EXTRA[ty], nil
        if ty == "electric-pole" and not ghost then      -- each wire is sent once, by the pole with the lower number
          turn = pole_turn(e)
          for _, c in pairs(wires(e)) do
            local o = c.target.owner
            if o.unit_number > e.unit_number then for _, v in pairs{r2(p.x), r2(p.y), id(e.name), turn, r2(o.position.x), r2(o.position.y), id(o.name), pole_turn(o)} do out.w[#out.w + 1] = v end end
          end
        end
        out.e[#out.e + 1] = {id(ghost and e.ghost_name or e.name), r2(p.x), r2(p.y), turn or e.supports_direction and e.direction or 0, f and try(f, e) or 0,
          ghost and 1 or 0, TINT[ty] and paint(e, out.c) or 0}
      end
    end
  end end
  if not part or part > 23 then for _, d in pairs(surface.find_decoratives_filtered{area = {{ax, ay}, {ax + size, ay + size}}}) do
    local o, p = out.d, d.position      -- the search also returns the row just past the edge
    if p.x >= ax and p.x < ax + size and p.y >= ay and p.y < ay + size then o[#o + 1] = id(d.decorative.name); o[#o + 1] = p.x; o[#o + 1] = p.y; o[#o + 1] = d.amount end
  end end
  return out
end

local function vehicle(e) local c = e.color; return {c = c and {r2(c.r), r2(c.g), r2(c.b)} or nil, n = e.name, x = r2(e.position.x), y = r2(e.position.y), o = r2(e.orientation * 100) / 100, u = e.unit_number} end
local function state()
  local out = {tick = game.tick, players = {}, trains = {}, cars = {}}
  for _, p in pairs(game.connected_players) do
    local pos, surf, c = p.physical_position, p.physical_surface_index, p.color
    if p.show_on_map then      -- a player who hides on the game's map stays hidden here
    local d = p.character and p.character.valid and p.character.direction or 0
    out.players[#out.players + 1] = {id = p.index, name = p.name, x = r2(pos.x), y = r2(pos.y), s = surf, d = d,
      c = {r2(c.r), r2(c.g), r2(c.b)}, v = p.physical_vehicle and p.physical_vehicle.name or nil, afk = p.afk_time > 18000 or nil}
    end
  end
  for _, t in pairs(game.train_manager.get_trains{}) do
    for _, w in pairs(t.carriages) do local v = vehicle(w); v.s = w.surface_index; v.sp = r2(t.speed); v.t = t.id; out.trains[#out.trains + 1] = v end
  end
  local cars = store().cars
  for k, e in pairs(cars) do
    if not e.valid then cars[k] = nil
    elseif e.force.name == "player" then local v = vehicle(e); v.s = e.surface_index; out.cars[#out.cars + 1] = v end
  end
  return out
end

local function command(name, fn)
  commands.add_command(name, "Live map (server only)", function(ev)
    if ev.player_index then return end
    local cost = helpers.create_profiler()
    local ok, err = pcall(fn, ev.parameter or "")
    cost.stop()
    if not ok then reply{error = tostring(err)} end
    rcon.print({"", "#", cost})      -- what it really cost the game, so the map can stay inside its limit
  end)
end
function M.add_commands()
  commands.add_command("livemap", "Choose what the web map shows (admins)", function(ev)
    local p = ev.player_index and game.get_player(ev.player_index); if not p then return end
    if p.admin then settings(p) else p.print("Only admins can change the live map.") end
  end)
  command("lm_config", function() local o = {}; for _, q in pairs(PARTS) do o[q[1]] = allowed(q[1]) end; reply(o) end)
  command("lm_log", function() local m = store(); reply(m.log or {}) end)
  command("lm_state", function() reply(state()) end)
  command("lm_surfaces", function()
    local out = {}
    local f = game.forces.player
    for _, s in pairs(game.surfaces) do if not f.get_surface_hidden(s) then
      local pf = try(function() return s.platform end)
      out[#out + 1] = {i = s.index, name = s.name, seed = s.map_gen_settings.seed, planet = s.planet and s.planet.name or nil, platform = pf and pf.name or nil, at = pf and pf.space_location and pf.space_location.name or nil,
        from = pf and pf.space_connection and pf.space_connection.from.name or nil, to = pf and pf.space_connection and pf.space_connection.to.name or nil}
    end end
    reply(out)
  end)
  command("lm_chunks", function(p)
    local s, out, f = game.surfaces[tonumber(p)], {}, game.forces.player
    if s then for c in s.get_chunks() do if f.is_chunk_charted(s, c) then out[#out + 1] = c.x .. "," .. c.y end end end
    rcon.print(table.concat(out, ";"))
  end)
  command("lm_chunk", function(p)
    local s, x, y = p:match("^(%d+) (-?%d+) (-?%d+)$")
    reply(chunk(game.surfaces[tonumber(s)], tonumber(x), tonumber(y)))
  end)
  -- map tags and station names, plus every player's colour for the buildings they own
  command("lm_labels", function()
    local out, f = {tags = {}, colors = {}}, game.forces.player
    for _, s in pairs(game.surfaces) do
      for _, t in pairs(f.find_chart_tags(s)) do out.tags[#out.tags + 1] = {s.index, r2(t.position.x), r2(t.position.y), t.text, 0} end
    end
    for _, e in pairs(game.train_manager.get_train_stops{force = f}) do out.tags[#out.tags + 1] = {e.surface_index, r2(e.position.x), r2(e.position.y), e.backer_name, 1} end
    local k = f.color; out.colors[1] = {0, r2(k.r), r2(k.g), r2(k.b)}      -- 0 = built by nobody in particular
    for _, p in pairs(game.players) do local c = p.color; out.colors[#out.colors + 1] = {p.index, r2(c.r), r2(c.g), r2(c.b)} end
    reply(out)
  end)
  -- things that move, only in chunks the force can see right now, like the game's own map
  command("lm_live", function(q)
    local s, x1, y1, x2, y2, what = q:match("^(%d+) (-?%d+) (-?%d+) (-?%d+) (-?%d+) ?(%l*)$")
    s = game.surfaces[tonumber(s)]
    local kinds, own = {}, {}      -- own turrets and towers are known without a radar
    for _, k in pairs{{"e", "unit", "spider-unit", "segmented-unit", "segment", "asteroid", "fish"}, {"r", "construction-robot", "logistic-robot", "combat-robot"}, {"g", "rail-signal", "rail-chain-signal"}, {"a", "ammo-turret", "electric-turret", "fluid-turret", "artillery-turret", "agricultural-tower"}} do
      if what:find(k[1]) then for i = 2, #k do kinds[#kinds + 1] = k[i]; if k[1] == "a" then own[#own + 1] = k[i] end end end
    end
    local out, f, SIG = {m = {}, g = {}, a = {}, k = {}}, game.forces.player, defines.signal_state
    local CH = defines.chain_signal_state
    for cy = tonumber(y1), tonumber(y2) do for cx = tonumber(x1), tonumber(x2) do
      local kinds = f.is_chunk_visible(s, {cx, cy}) and kinds or f.is_chunk_charted(s, {cx, cy}) and own or {}
      if #kinds > 0 and #out.m < 1500 then
        local area = {{cx * 32, cy * 32}, {cx * 32 + 32, cy * 32 + 32}}
        for _, e in pairs(s.find_entities_filtered{area = area, type = kinds}) do
          local p, ty = e.position, e.type
          if ty == "rail-signal" or ty == "rail-chain-signal" then
            local c, v = 0, ty == "rail-chain-signal" and e.chain_signal_state or nil
            if v then c = v == CH.all_open and 0 or v == CH.partially_open and 2 or 3 else v = e.signal_state; c = v == SIG.open and 0 or v == SIG.closed and 3 or 1 end
            out.g[#out.g + 1] = {p.x, p.y, c}
          elseif ty == "agricultural-tower" then
            local c = try(function() return e.crane_end_position_3d end)
            if c then out.k[#out.k + 1] = {p.x, p.y, r2(c.x or c[1]), r2(c.y or c[2]), r2(c.z or c[3])} end
          elseif ty:sub(-6) == "turret" then
            if e.force == f and try(function() return e.shooting_target end) then out.a[#out.a + 1] = {r2(p.x), r2(p.y), r2(e.orientation * 100) / 100} end
          elseif p.x >= area[1][1] and p.x < area[2][1] and p.y >= area[1][2] and p.y < area[2][2] then
            out.m[#out.m + 1] = {e.unit_number or 0, e.name, r2(p.x), r2(p.y), r2(try(function() return e.orientation end) or 0)}
          end
        end
        if s.platform and what:find("e") then for _, c in pairs(try(function() return s.platform.find_asteroid_chunks_filtered{area = area} end) or {}) do      -- small pieces are no entities
          local p = c.position; out.m[#out.m + 1] = {0, c.name, r2(p.x or p[1]), r2(p.y or p[2]), 0}
        end end
      end
    end end
    reply(out)
  end)
  -- What mods draw with their scripts, whichever mod it is: animations, pictures and words.
  -- Most of it never changes, so that is remembered for a while and only visibility and colour are read each time.
  -- (What is remembered is only used for the answer, never for the game itself.)
  local known, names, count = {}, {}, 0
  local RIDES = {character = true, car = true, ["spider-vehicle"] = true, locomotive = true, ["cargo-wagon"] = true, ["fluid-wagon"] = true, ["artillery-wagon"] = true, unit = true}
  local function place(k, id)
    local t = k.t; local e = t.entity; local p, d = e and e.valid and e.position or t.position, t.offset or {}
    if not p then k.x = nil; return end
    k.x, k.y, k.at = r2(p.x + (d.x or d[1] or 0)), r2(p.y + (d.y or d[2] or 0)), {math.floor(p.x / 32), math.floor(p.y / 32)}
    k.head = k.n and "[" .. id .. "," .. k.n .. "," .. k.x .. "," .. k.y .. "," or nil
  end
  local function learn(o, id)
    local ty = o.type; local k = {till = game.tick + 1200 + id % 600}
    if (ty == "animation" or ty == "sprite" or ty == "text") and o.render_mode ~= "chart" and not (o.players and #o.players > 0) then
      k.s, k.t, k.alt = o.surface.index, o.target, o.only_in_alt_mode and 1 or 0
      if ty ~= "text" then
        local n = ty == "sprite" and o.sprite or o.animation; if not names[n] then names[#names + 1] = n; names[n] = #names - 1 end; k.n = names[n]
        local moving = ty == "animation"; k.tail = table.concat({"", r2(o.x_scale), k.alt, moving and r2(o.animation_offset) or 0, moving and r2(o.animation_speed) or 0}, ",") .. "]"
      end
      local e = k.t.entity; k.moves = not e or not e.valid or RIDES[e.type] or false; place(k, id)
    end
    return k
  end
  command("lm_drawn", function(q)
    local s, f, d, words, now, floor = tonumber(q), game.forces.player, {}, {}, game.tick, math.floor
    count = count + 1; if count > 2000 then known, names, count = {}, {}, 0 end
    if game.surfaces[s] then for _, o in pairs(rendering.get_all_objects()) do
      if o.visible and #d < 1200 then
        local id = o.id; local k = known[id]
        if not k or k.till < now or k.till > now + 1800 then k = learn(o, id); known[id] = k elseif k.moves and k.s == s then k.t = o.target; place(k, id) end
        if k.s == s and k.x and f.is_chunk_charted(s, k.at) then
          if k.head then
            local c = o.color; d[#d + 1] = k.head .. floor(c.r * 255 + .5) .. "," .. floor(c.g * 255 + .5) .. "," .. floor(c.b * 255 + .5) .. "," .. floor(c.a * 255 + .5) .. k.tail
          elseif #words < 200 then local w = o.text; if type(w) == "string" then words[#words + 1] = {k.x, k.y, w, k.alt} end end
        end
      end
    end end
    local list = {}; for i = 1, #names do list[i] = names[i] end
    rcon.print('{"n":' .. pack(list) .. ',"d":[' .. table.concat(d, ",") .. '],"t":' .. pack(words) .. "}")
  end)
  command("lm_stats", function()
    local f, e, out = game.forces.player, game.forces.enemy, {surfaces = {}}
    out.played, out.rockets = game.ticks_played, f.rockets_launched
    local r = f.current_research
    if r then out.research, out.level, out.progress = r.name, r.level, r2(f.research_progress) end
    for _, s in pairs(game.surfaces) do
      local kills = 0
      for n, c in pairs(try(function() return f.get_kill_count_statistics(s).input_counts end) or {}) do
        local t = prototypes.entity[n] and prototypes.entity[n].type
        if t == "unit" or t == "unit-spawner" or t == "turret" or t == "spider-unit" or t == "segmented-unit" then kills = kills + c end
      end
      out.surfaces[#out.surfaces + 1] = {i = s.index, evo = r2(e.get_evolution_factor(s) * 100), kills = kills, pollution = math.floor(try(function() return s.get_total_pollution() end) or 0)}
    end
    reply(out)
  end)
  command("lm_part", function(q)
    local s, x, y, p = q:match("^(%d+) (-?%d+) (-?%d+) (%d+)$")
    reply(chunk(game.surfaces[tonumber(s)], tonumber(x), tonumber(y), tonumber(p)))
  end)
  -- alt mode, in squares of 16 x 16 tiles, one line each: x, y, kind, then names. Kinds: 0 main icon, 1 contents, 2 filters,
  -- 3 modules and 8 science packs by slot, 4 pipe connections (name, x, y, direction, flow), 5 all pipes with one fluid (corner x, y, then steps),
  -- 6 splitter (filter, input side, output side), 7 a wagon (its number instead of x)
  local INV = defines.inventory
  local function top(inv, n)
    local l, o = inv and inv.get_contents() or {}, {}
    table.sort(l, function(a, b) return a.count > b.count or a.count == b.count and a.name < b.name end)
    for i = 1, math.min(n, #l) do o[i] = l[i].name end
    return o
  end
  local function slots(inv)
    if not inv or inv.is_empty() then return {} end
    local o = {}; for i = 1, #inv do local q = inv[i]; o[i] = q.valid_for_read and q.name or "" end
    return o
  end
  local function plain(f) while type(f) == "table" or type(f) == "userdata" do f = f.name end; return f end
  local function filters(e, n)
    local o = {}
    for i = 1, math.min(e.filter_slot_count or 0, n) do local f = plain(e.get_filter(i)); if f then o[#o + 1] = f end end
    return o
  end
  local function machine(e)
    local r = plain(e.get_recipe()); if not r and e.type == "furnace" then r = plain(e.previous_recipe) end
    if r then return 0, {"r:" .. r} end
  end
  local function chest(e) return 1, top(e.get_inventory(INV.chest), 4) end
  local function split(e)
    local f, i, o = plain(e.splitter_filter), e.splitter_input_priority, e.splitter_output_priority
    if f or i ~= "none" or o ~= "none" then return 6, {f or "", i, o} end
  end
  local function loader(e) return 2, filters(e, 4) end
  local function ammo(e)
    local inv = e.get_inventory(e.type == "artillery-turret" and INV.artillery_turret_ammo or INV.turret_ammo)
    for i = 1, #inv do if inv[i].valid_for_read then return 0, {inv[i].name} end end
  end
  local hidden = {}      -- connections the game itself never marks, by building
  local WAY = {input = 0, output = 1}
  local function joints(e)
    local o, craft, bare, n = {}, e.type == "assembling-machine" or e.type == "furnace", e.type == "pump" or e.type == "valve", e.name
    for i = 1, e.fluids_count do
      local f = not bare and (e.get_fluid(i) or e.get_fluid_filter(i))
      if f or not craft then
        for k, c in pairs(e.get_fluid_box_pipe_connections(i) or {}) do
          if hidden[n] and hidden[n][i .. "," .. k] == nil or not hidden[n] then
            hidden[n] = hidden[n] or {}
            hidden[n][i .. "," .. k] = try(function() local b = e.get_fluid_box_prototype(i); return b.pipe_connections[k].hide_connection_info end) or false
          end
          if not hidden[n][i .. "," .. k] and c.target_position then
            local p, q = c.position, c.target_position
            local d = math.abs(q.x - p.x) > math.abs(q.y - p.y) and (q.x > p.x and 1 or 3) or q.y > p.y and 2 or 0
            o[#o + 1] = '"' .. (f and "f:" .. f.name or "") .. '",' .. r2(p.x) .. "," .. r2(p.y) .. "," .. d .. "," .. (WAY[c.flow_direction] or 2)
          end
        end
      end
    end
    return o
  end
  local ALT = {["assembling-machine"] = machine, ["furnace"] = machine, ["rocket-silo"] = machine, ["container"] = chest, ["logistic-container"] = chest,
    ["infinity-container"] = chest, ["linked-container"] = chest, ["inserter"] = function(e) if e.use_filters then return 2, filters(e, 4) end end,
    ["splitter"] = split, ["lane-splitter"] = split, ["loader"] = loader, ["loader-1x1"] = loader, ["ammo-turret"] = ammo, ["artillery-turret"] = ammo,
    ["storage-tank"] = function(e) local f = e.get_fluid(1); if f then return 0, {"f:" .. f.name} end end,
    ["beacon"] = function(e) return 3, slots(e.get_module_inventory()) end, ["lab"] = function(e) return 8, slots(e.get_inventory(INV.lab_input)) end,
    ["display-panel"] = function(e) local i = e.display_panel_icon; if i and i.name then return 0, {(i.type == "fluid" and "f:" or i.type == "virtual" and "s:" or "") .. i.name} end end,
    ["cargo-wagon"] = function(e) return 7, top(e.get_inventory(INV.cargo_wagon), 4) end,
    ["artillery-wagon"] = function(e) return 7, top(e.get_inventory(INV.artillery_wagon_ammo), 1) end,
    ["fluid-wagon"] = function(e) local f = e.get_fluid(1); if f then return 7, {"f:" .. f.name} end end}
  local JOINTS, MODULES = {}, {["assembling-machine"] = true, ["furnace"] = true, ["rocket-silo"] = true, ["lab"] = true, ["mining-drill"] = true}
  for _, t in pairs{"assembling-machine","furnace","pump","valve","boiler","generator","fusion-reactor","fusion-generator","offshore-pump","thruster","fluid-turret","mining-drill"} do JOINTS[t] = true end
  local GHOST = {["assembling-machine"] = machine, ["inserter"] = ALT.inserter, ["splitter"] = split}
  local KINDS, seen = {"entity-ghost"}, {}
  for _, l in pairs{ALT, JOINTS, MODULES} do for k in pairs(l) do if not seen[k] then seen[k] = true; KINDS[#KINDS + 1] = k end end end
  local function describe(e, p, ty, o)
    local at = "[" .. r2(p.x) .. "," .. r2(p.y) .. ","
    local look = ALT[ty]; if ty == "entity-ghost" then look = GHOST[e.ghost_type] end
    if look then
      local kind, names = look(e)
      if names and #names > 0 then o[#o + 1] = (kind == 7 and "[" .. e.unit_number .. ",0," or at) .. kind .. ',"' .. table.concat(names, '","') .. '"]' end
    end
    if MODULES[ty] then local m = slots(e.get_module_inventory()); if #m > 0 then o[#o + 1] = at .. '3,"' .. table.concat(m, '","') .. '"]' end end
    if JOINTS[ty] and e.fluids_count > 0 then local j = joints(e); if #j > 0 then o[#o + 1] = at .. "4," .. table.concat(j, ",") .. "]" end end
  end
  -- what combinators do, as the name of the picture on their screen
  local DO = {["*"] = "multiply", ["/"] = "divide", ["+"] = "plus", ["-"] = "minus", ["%"] = "modulo", ["^"] = "power", ["<<"] = "left_shift", [">>"] = "right_shift", AND = "and", OR = "or", XOR = "xor",
    ["<"] = "less", [">"] = "greater", ["="] = "equal", ["≠"] = "not_equal", ["!="] = "not_equal", ["≤"] = "less_or_equal", ["<="] = "less_or_equal", ["≥"] = "greater_or_equal", [">="] = "greater_or_equal",
    count = "count", random = "random", ["stack-size"] = "stack_size", ["rocket-capacity"] = "rocket_capacity", ["quality-filter"] = "quality", ["quality-transfer"] = "quality", ["quality-select"] = "quality", time = "time"}
  local function job(e, ty)
    local c = e.get_control_behavior(); c = c and c.parameters
    if ty == "arithmetic-combinator" then return DO[c and c.operation or "*"] end
    if ty == "decider-combinator" then local q = c and c.conditions and c.conditions[1]; return DO[q and q.comparator or "<"] end
    if c and c.operation and c.operation ~= "select" then return DO[c.operation] end
    return c and c.select_max == false and "min" or "max"
  end
  -- squares of 16 x 16 tiles, one line of answers each
  local function squares(q, kinds, each, last)
    local s, rest = q:match("^(%d+)(.*)$"); s = game.surfaces[tonumber(s)]
    local lines = {}
    for x, y in rest:gmatch(" (-?%d+) (-?%d+)") do
      x, y = x * 16, y * 16; local o, more = {}, {}
      if s and game.forces.player.is_chunk_charted(s, {math.floor(x / 32), math.floor(y / 32)}) then
        for _, e in pairs(s.find_entities_filtered{area = {{x, y}, {x + 16, y + 16}}, type = kinds, force = "player"}) do
          local p = e.position
          if p.x >= x and p.x < x + 16 and p.y >= y and p.y < y + 16 then pcall(each, e, p, e.type, o, more, x, y) end
        end
      end
      if last then last(o, more, x, y) end
      lines[#lines + 1] = "[" .. table.concat(o, ",") .. "]"
    end
    rcon.print(table.concat(lines, "\n"))
  end
  command("lm_alt", function(q) squares(q, KINDS, describe) end)
  -- what pipes, tanks and screens show: 5 pipes, 9 a tank (fluid, how full), 10 a combinator's screen, 11 the text of a display panel
  local LOOK = {"pipe", "infinity-pipe", "storage-tank", "arithmetic-combinator", "decider-combinator", "selector-combinator", "display-panel"}
  command("lm_look", function(q)
    squares(q, LOOK, function(e, p, ty, o, pipes, x, y)
      if ty == "pipe" or ty == "infinity-pipe" then
        local f = e.get_fluid(1)
        if f then local l = pipes[f.name]; if not l then l = {}; pipes[f.name] = l end; l[#l + 1] = math.floor(p.x) - x + 16 * (math.floor(p.y) - y) end
        return
      end
      local at = "[" .. r2(p.x) .. "," .. r2(p.y) .. ","
      if ty == "storage-tank" then local f = e.get_fluid(1); if f then o[#o + 1] = at .. '9,"' .. f.name .. '",' .. r2(f.amount / math.max(1, e.get_fluid_capacity(1))) .. "]" end
      elseif ty == "display-panel" then local t = e.display_panel_text; if type(t) == "string" and t ~= "" and e.display_panel_always_show then o[#o + 1] = at .. "11," .. helpers.table_to_json{t}:sub(2, -2) .. "]" end
      else local n = job(e, ty); if n then o[#o + 1] = at .. '10,"' .. n .. '"]' end end
    end, function(o, pipes, x, y)
      for n, l in pairs(pipes) do o[#o + 1] = "[" .. x .. "," .. y .. ',5,"f:' .. n .. '",' .. table.concat(l, ",") .. "]" end
    end)
  end)
  -- red and green wires, each once: x, y, name, turn, side (1 = a combinator's output) for both ends, then 1 red or 2 green
  local W, CIRC = defines.wire_connector_id, {"electric-pole", "arithmetic-combinator", "decider-combinator", "selector-combinator", "constant-combinator", "power-switch", "inserter", "transport-belt", "splitter", "loader", "loader-1x1", "container",
    "logistic-container", "infinity-container", "linked-container", "proxy-container", "furnace", "assembling-machine", "boiler", "offshore-pump", "pipe", "infinity-pipe", "pipe-to-ground", "radar", "lamp", "wall", "gate", "lab", "accumulator", "land-mine", "rocket-silo", "cargo-landing-pad", "roboport",
    "storage-tank", "pump", "valve", "reactor", "heat-pipe", "mining-drill", "ammo-turret", "electric-turret", "artillery-turret", "fluid-turret", "train-stop", "rail-signal", "rail-chain-signal", "programmable-speaker", "display-panel", "space-platform-hub", "asteroid-collector", "agricultural-tower"}
  local ENDS = {{W.circuit_red, 1}, {W.circuit_green, 2}, {W.combinator_output_red, 1}, {W.combinator_output_green, 2}}
  local OUT = {[W.combinator_output_red] = 1, [W.combinator_output_green] = 1}
  local function tip(e, id) local p = e.position; return r2(p.x) .. "," .. r2(p.y) .. ',"' .. e.name .. '",' .. (e.type == "electric-pole" and pole_turn(e) or e.supports_direction and e.direction or 0) .. "," .. (OUT[id] or 0) end
  command("lm_wires", function(q)
    squares(q, CIRC, function(e, p, ty, o)
      for i = 1, ty:sub(-10) == "combinator" and 4 or 2 do
        local c = e.get_wire_connector(ENDS[i][1], false)
        if c then for _, w in pairs(c.real_connections) do
          local t, u = w.target.owner, e.unit_number
          if w.origin ~= defines.wire_origin.radars and (t.unit_number > u or t.unit_number == u and w.target.wire_connector_id > ENDS[i][1]) then o[#o + 1] = "[" .. tip(e, ENDS[i][1]) .. "," .. tip(t, w.target.wire_connector_id) .. "," .. ENDS[i][2] .. "]" end
        end end
      end
    end)
  end)
  -- windows: only asked while somebody has one open
  local PREC = {}
  for i, n in pairs{"five_seconds","one_minute","ten_minutes","one_hour","ten_hours","fifty_hours","two_hundred_fifty_hours","one_thousand_hours"} do PREC[i] = defines.flow_precision_index[n] end
  local function network(s, x, y)
    s, x, y = game.surfaces[tonumber(s)], tonumber(x), tonumber(y)
    local e = s and s.find_entities_filtered{type = "electric-pole", area = {{x - 0.6, y - 0.6}, {x + 0.6, y + 0.6}}, force = "player", limit = 1}[1]
    return e, e and e.electric_network_statistics
  end
  command("lm_power", function(q)
    local s, x, y, p = q:match("^(%d+) (%S+) (%S+) (%d)$")
    local e, st = network(s, x, y)
    if not st then reply{gone = true}; return end
    local out, f = {id = e.electric_network_id, tick = game.tick, lists = {}}, try(function() return e.electric_network.parent_network.flow_last_tick end)
    if f then out.flow = {}; for k, v in pairs(f) do out.flow[k] = v end end
    for i, k in pairs{"input", "output", "storage"} do
      local l = {}
      for n in pairs(st[k .. "_counts"]) do
        local at = PREC[tonumber(p)]
        l[#l + 1] = {n, at and st.get_flow_count{name = n, category = k, precision_index = at, count = false} or st[k .. "_counts"][n], st.get_flow_count{name = n, category = k, precision_index = at or PREC[1], count = true}}
      end
      out.lists[i] = l
    end
    reply(out)
  end)
  -- a stretch of the graph for a few names, newest first
  command("lm_flow", function(q)
    local s, x, y, p, k, a, b, by, names = q:match("^(%d+) (%S+) (%S+) (%d) (%l+) (%d+) (%d+) (%d+) (.+)$")
    local _, st = network(s, x, y); local out = {}
    if st then for n in names:gmatch("%S+") do
      local l = {}
      for i = tonumber(a), tonumber(b), tonumber(by) do l[#l + 1] = string.format("%.4g", st.get_flow_count{name = n, category = k, precision_index = PREC[tonumber(p)], sample_index = i, count = false}) end
      out[#out + 1] = "[" .. table.concat(l, ",") .. "]"
    end end
    rcon.print("[" .. table.concat(out, ",") .. "]")
  end)
  -- production, fluids, kills, pollution and buildings: the same numbers as the game's own windows
  local FLOWS = {"get_item_production_statistics", "get_fluid_production_statistics", "get_kill_count_statistics", false, "get_entity_build_count_statistics"}
  local function flows(s, k)
    s, k = game.surfaces[tonumber(s)], tonumber(k); if not s then return end
    if k == 4 then return s.pollution_statistics end
    return game.forces.player[FLOWS[k]](s)
  end
  command("lm_prod", function(q)
    local s, k, p = q:match("^(%d+) (%d) (%d)$"); local st, out = flows(s, k), {}
    if not st then reply{gone = true}; return end
    for i, c in pairs{"input", "output"} do
      local l, at = {}, PREC[tonumber(p)]
      for n, all in pairs(st[c .. "_counts"]) do
        local v = at and st.get_flow_count{name = n, category = c, precision_index = at, count = true} or all
        if v > 0 then l[#l + 1] = '["' .. n .. '",' .. string.format("%.5g", v) .. "]" end
      end
      out[i] = "[" .. table.concat(l, ",") .. "]"
    end
    rcon.print('{"lists":[' .. table.concat(out, ",") .. "]}")
  end)
  command("lm_pflow", function(q)
    local s, kind, p, k, a, b, by, names = q:match("^(%d+) (%d) (%d) (%l+) (%d+) (%d+) (%d+) (.+)$")
    local st, out = flows(s, kind), {}
    if st then for n in names:gmatch("%S+") do
      local l = {}
      for i = tonumber(a), tonumber(b), tonumber(by) do l[#l + 1] = string.format("%.4g", st.get_flow_count{name = n, category = k, precision_index = PREC[tonumber(p)], sample_index = i, count = false}) end
      out[#out + 1] = "[" .. table.concat(l, ",") .. "]"
    end end
    rcon.print("[" .. table.concat(out, ",") .. "]")
  end)
  local STATUS = {}; for k, v in pairs(defines.entity_status) do STATUS[v] = k end
  local function contents(inv, most)
    local l, o = inv.get_contents(), {}; table.sort(l, function(a, b) return a.count > b.count or a.count == b.count and a.name < b.name end)
    for i = 1, math.min(most, #l) do o[i] = {l[i].name, l[i].count, l[i].quality ~= "normal" and l[i].quality or nil} end
    return o
  end
  local function signals(e)
    local o = {}
    for i = 1, 4 do
      local c = e.get_wire_connector(ENDS[i][1], false)
      if c and c.real_connection_count > 0 then
        local l, g = e.get_signals(ENDS[i][1]) or {}, {c = ENDS[i][2], out = OUT[ENDS[i][1]], id = c.network_id, l = {}}
        table.sort(l, function(a, b) return math.abs(a.count) > math.abs(b.count) end)
        for j = 1, math.min(#l, 80) do local q = l[j].signal; g.l[j] = {q.name, l[j].count, q.quality ~= "normal" and q.quality or "", q.type} end
        g.n = #l; o[#o + 1] = g
      end
    end
    return o
  end
  -- one building: what it does right now, what is inside, and the signals on its wires
  command("lm_entity", function(q)
    local s, x, y = q:match("^(%d+) (%S+) (%S+)$"); s, x, y = game.surfaces[tonumber(s)], tonumber(x), tonumber(y)
    local e
    if s and game.forces.player.is_chunk_charted(s, {math.floor(x / 32), math.floor(y / 32)}) then
      for _, c in pairs(s.find_entities_filtered{area = {{x - .1, y - .1}, {x + .1, y + .1}}}) do
        if not SKIP[c.type] and math.abs(c.position.x - x) < .1 and math.abs(c.position.y - y) < .1 and (not e or c.type ~= "resource") then e = c end
      end
    end
    if not e then reply{gone = true}; return end
    local ty = e.type; local o = {n = e.name, t = ty, x = r2(e.position.x), y = r2(e.position.y)}
    if ty == "entity-ghost" then o.ghost, o.n = true, e.ghost_name; reply(o); return end
    if ty == "resource" then o.amount = e.amount; reply(o); return end
    local get = function(k) return try(function() return e[k] end) end
    o.st = e.status and STATUS[e.status]; o.health = e.is_entity_with_health and r2(e.get_health_ratio() or 1) or nil
    o.q = e.quality.name ~= "normal" and e.quality.name or nil
    local u = get("last_user"); o.by = u and u.name or nil
    if ty == "assembling-machine" or ty == "furnace" or ty == "rocket-silo" then
      local r = plain(e.get_recipe()); if not r and ty == "furnace" then r = plain(e.previous_recipe) end
      o.recipe, o.done, o.made, o.speed = r, r2(e.crafting_progress or 0), e.products_finished, r2(e.crafting_speed or 0)
    end
    if ty == "mining-drill" then local t = e.mining_target; if t and t.valid then o.mines, o.left = t.name, try(function() return t.amount end) end end
    for _, k in pairs{"speed_bonus", "productivity_bonus", "consumption_bonus", "pollution_bonus"} do local v = get(k); if v and math.abs(v) > .001 then o[k] = r2(v) end end
    local full = get("electric_buffer_size"); if full and full > 0 then o.energy = r2(math.min(1, e.energy / full)); if ty == "accumulator" then o.stored = e.energy end end
    o.heat = get("temperature"); o.heat = o.heat and r2(o.heat)
    if ty:sub(-6) == "turret" then o.kills, o.damage = get("kills"), get("damage_dealt"); o.damage = o.damage and math.floor(o.damage) end
    o.inv = {}
    for i = 1, try(function() return e.get_max_inventory_index() end) or 0 do
      local inv = e.get_inventory(i)
      if inv and #inv > 0 then o.inv[#o.inv + 1] = {try(function() return e.get_inventory_name(i) end) or "", contents(inv, 60), #inv} end
    end
    o.fluids = {}
    for i = 1, try(function() return e.fluids_count end) or 0 do
      local f = e.get_fluid(i); if f then o.fluids[#o.fluids + 1] = {f.name, math.floor(f.amount * 10) / 10, math.floor(e.get_fluid_capacity(i) or 0), math.floor(f.temperature or 0)} end
    end
    o.signals = try(signals, e)
    local n = get("logistic_network") or try(function() return e.logistic_cell.logistic_network end); o.net = n and n.valid and n.network_id or nil
    reply(o)
  end)
  command("lm_nets", function(q)
    local s, out = game.surfaces[tonumber(q)], {}
    for _, n in pairs(s and game.forces.player.logistic_networks[s.name] or {}) do
      local c = n.cells[1]; local at = c and c.owner.valid and c.owner.position
      if at and not c.mobile then out[#out + 1] = {i = n.network_id, name = n.custom_name, cells = #n.cells, l = {n.available_logistic_robots, n.all_logistic_robots}, c = {n.available_construction_robots, n.all_construction_robots}, x = r2(at.x), y = r2(at.y)} end
      if #out >= 100 then break end
    end
    reply(out)
  end)
  command("lm_net", function(q)
    local s, id = q:match("^(%d+) (%d+)$"); s, id = game.surfaces[tonumber(s)], tonumber(id)
    for _, n in pairs(s and game.forces.player.logistic_networks[s.name] or {}) do if n.network_id == id then
      local l, o = n.get_contents(), {}; table.sort(l, function(a, b) return a.count > b.count or a.count == b.count and a.name < b.name end)
      for i = 1, math.min(#l, 300) do o[i] = {l[i].name, l[i].count, l[i].quality ~= "normal" and l[i].quality or nil} end
      reply{i = id, name = n.custom_name, cells = #n.cells, l = {n.available_logistic_robots, n.all_logistic_robots}, c = {n.available_construction_robots, n.all_construction_robots}, items = o, kinds = #l,
        points = {#n.provider_points, #n.storage_points, #n.requester_points}}
      return
    end end
    reply{gone = true}
  end)
  -- the alerts of whoever is playing, as the game shows them at the bottom right
  local ALERT = {}; for k, v in pairs(defines.alert_type) do ALERT[v] = k end
  command("lm_alerts", function()
    local p, out, sum = game.connected_players[1], {}, {}
    if p then for si, types in pairs(p.get_alerts{}) do for ty, l in pairs(types) do
      local k = ALERT[ty]; sum[k] = (sum[k] or 0) + #l
      for i, a in pairs(l) do
        if i > 25 or #out >= 150 then break end
        local at, n = a.position, a.prototype and a.prototype.name
        if a.target and a.target.valid then at, n = a.target.position, a.target.name end
        out[#out + 1] = {k, si, at and r2(at.x) or false, at and r2(at.y) or false, n or "", math.floor((game.tick - a.tick) / 60)}
      end
    end end end
    reply{sum = sum, list = out}
  end)
  command("lm_research", function()
    local f, out = game.forces.player, {queue = {}, progress = 0}
    for _, t in pairs(f.research_queue or {}) do out.queue[#out.queue + 1] = {t.name, t.level, t.research_unit_count, r2(t.saved_progress or 0)} end
    if f.current_research then out.progress = math.floor(f.research_progress * 10000) / 10000; out.bonus = r2(f.laboratory_speed_modifier or 0); out.prod = r2(f.laboratory_productivity_bonus or 0) end
    reply(out)
  end)
  -- part 0-7 of all technologies: 2 = done, 1 = can be started, 0 = not yet, then the level
  command("lm_techs", function(q)
    local part, i, out = tonumber(q) or 0, 0, {}
    for n, t in pairs(game.forces.player.technologies) do
      i = i + 1
      if i % 8 == part and (t.enabled or t.visible_when_disabled) then
        local v = t.researched and 2 or 1
        if v == 1 then for _, r in pairs(t.prerequisites) do if not r.researched then v = 0; break end end end
        out[#out + 1] = '"' .. n .. '":[' .. v .. "," .. t.level .. "," .. r2(t.saved_progress or 0) .. "," .. (try(function() return t.research_unit_count end) or 0) .. "]"
      end
    end
    rcon.print("{" .. table.concat(out, ",") .. "}")
  end)
  local STATE = {}; for k, v in pairs(defines.train_state) do STATE[v] = k end
  local PSTATE = {}; for k, v in pairs(defines.space_platform_state) do PSTATE[v] = k end
  local function goods(l) local o = {}; for _, c in pairs(l) do o[#o + 1] = {c.name, c.count, c.quality ~= "normal" and c.quality or nil} end; return o end
  local function plan(sch)
    if not sch then return nil end
    local o = {current = sch.current, records = {}}
    for i, r in pairs(sch.records) do
      local w = {}
      for _, c in pairs(r.wait_conditions or {}) do
        local n = c.condition
        w[#w + 1] = {t = c.type, both = c.compare_type == "and", ticks = c.ticks, station = c.station, planet = c.planet, damage = c.damage,
          sig = n and n.first_signal and n.first_signal.name, kind = n and n.first_signal and n.first_signal.type, op = n and n.comparator, n = n and n.constant, sig2 = n and n.second_signal and n.second_signal.name}
      end
      o.records[i] = {name = r.station, temporary = r.temporary or nil, w = w}
      if i >= 40 then break end
    end
    return o
  end
  command("lm_trains", function()
    local out = {}
    for _, t in pairs(game.train_manager.get_trains{force = "player"}) do
      local sch, l = t.schedule, t.front_stock
      out[#out + 1] = {i = t.id, n = #t.carriages, st = STATE[t.state], manual = t.manual_mode or nil, group = t.group ~= "" and t.group or nil,
        to = sch and sch.records[sch.current] and sch.records[sch.current].station or nil, x = l and r2(l.position.x), y = l and r2(l.position.y), s = l and l.surface_index}
      if #out >= 200 then break end
    end
    reply(out)
  end)
  command("lm_train", function(q)
    local t = game.train_manager.get_train_by_id(tonumber(q)); if not t then reply{gone = true}; return end
    local out, fuel = {i = t.id, st = STATE[t.state], manual = t.manual_mode, group = t.group, speed = math.floor(math.abs(t.speed) * 2160) / 10, plan = plan(t.schedule), cars = {}}, {}
    out.at = t.station and t.station.backer_name or nil
    for _, c in pairs(t.carriages) do out.cars[#out.cars + 1] = {c.name, c.type} end
    out.items = goods(t.get_contents()); out.fluids = {}
    for n, v in pairs(t.get_fluid_contents()) do out.fluids[#out.fluids + 1] = {n, math.floor(v)} end
    for _, side in pairs(t.locomotives) do for _, l in pairs(side) do local inv = l.get_fuel_inventory(); if inv then for _, c in pairs(inv.get_contents()) do fuel[c.name] = (fuel[c.name] or 0) + c.count end end end end
    out.fuel = {}; for n, v in pairs(fuel) do out.fuel[#out.fuel + 1] = {n, v} end
    local p = t.path
    if p then
      out.left = math.floor(p.total_distance - p.travelled_distance); out.path = {}
      local step = math.max(1, math.ceil((p.size - p.current) / 150))
      for i = p.current, p.size, step do local r = p.rails[i]; if r and r.valid then out.path[#out.path + 1] = r.position.x; out.path[#out.path + 1] = r.position.y end end
    end
    reply(out)
  end)
  command("lm_platforms", function()
    local out = {}
    for _, p in pairs(game.forces.player.platforms) do if p.valid then
      local hub, c = p.hub, p.space_connection
      local inv = hub and hub.get_inventory(defines.inventory.hub_main)
      local l = inv and inv.get_contents() or {}; table.sort(l, function(a, b) return a.count > b.count or a.count == b.count and a.name < b.name end)
      while #l > 60 do l[#l] = nil end
      out[#out + 1] = {i = p.index, name = p.name, st = PSTATE[p.state], paused = p.paused or nil, at = p.space_location and p.space_location.name, last = p.last_visited_space_location and p.last_visited_space_location.name,
        from = c and c.from.name, to = c and c.to.name, far = c and r2(p.distance), long = c and c.length, speed = math.floor((p.speed or 0) * 600) / 10, mass = math.floor(p.weight / 1000), s = p.surface and p.surface.index,
        damage = try(function() return #p.damaged_tiles end) or 0, plan = plan(p.schedule), items = goods(l)}
    end end
    reply(out)
  end)
  -- pollution of the chunks in a block: x, y, amount
  command("lm_pollution", function(q)
    local s, x1, y1, x2, y2 = q:match("^(%d+) (-?%d+) (-?%d+) (-?%d+) (-?%d+)$")
    s = game.surfaces[tonumber(s)]; local out, f = {}, game.forces.player
    if s and s.pollutant_type then for y = tonumber(y1), tonumber(y2) do for x = tonumber(x1), tonumber(x2) do
      local v = s.get_pollution({x * 32, y * 32})
      if v >= 1 and f.is_chunk_charted(s, {x, y}) then out[#out + 1] = x .. "," .. y .. "," .. math.floor(v) end
    end end end
    rcon.print("[" .. table.concat(out, ",") .. "]")
  end)
  -- several chunks in one go; the first line says how many people are playing, so the map knows how gentle to be
  command("lm_many", function(q)
    local out = {tostring(#game.connected_players)}
    for i, x, y in q:gmatch("(%d+) (-?%d+) (-?%d+)") do
      local sf = game.surfaces[tonumber(i)]
      out[#out + 1] = sf and pack(chunk(sf, tonumber(x), tonumber(y))) or ""
    end
    rcon.print(table.concat(out, "\n"))
  end)
  command("lm_dirty", function()
    local m = store()
    local out = {game.tick .. " " .. #game.connected_players .. " " .. (m.rev or 0) .. " " .. (m.logged or 0)}
    for k, v in pairs(store().dirty) do out[#out + 1] = k .. ":" .. (v == 1 and 1 or 2) end      -- saves from an older version hold "true" here
    store().dirty = {}
    rcon.print(table.concat(out, ";"))
  end)
  commands.add_command("lm_end", "Live map (server only)", function(ev) if not ev.player_index then rcon.print("lm_end") end end)
end
return M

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
  if not storage.livemap then storage.livemap = {dirty = {}} end
  return storage.livemap
end
local function mark(surface, x, y)
  store().dirty[surface.index .. ":" .. math.floor(x / 32) .. ":" .. math.floor(y / 32)] = true
end
-- neighbours change shape too (belts, pipes, walls), so mark one tile around
local function mark_entity(e)
  if not (e and e.valid) then return end
  local s, b = e.surface, e.bounding_box
  mark(s, b.left_top.x - 1, b.left_top.y - 1); mark(s, b.right_bottom.x + 1, b.left_top.y - 1)
  mark(s, b.left_top.x - 1, b.right_bottom.y + 1); mark(s, b.right_bottom.x + 1, b.right_bottom.y + 1)
end
local function on_entity(ev)
  local e = ev.entity or ev.destination; mark_entity(e)
  if e and e.valid and e.type == "electric-pole" then
    local ok, c = pcall(function() return e.get_wire_connector(defines.wire_connector_id.pole_copper, true).connections end)
    if ok then for _, w in pairs(c) do mark_entity(w.target.owner) end end
  end
end
local function on_tiles(ev)
  local s = game.surfaces[ev.surface_index]
  if s then for _, t in pairs(ev.tiles) do mark(s, t.position.x, t.position.y) end end
end
local function on_chart(ev)
  local s = ev.surface_index and game.surfaces[ev.surface_index]
  if s then mark(s, ev.position.x * 32, ev.position.y * 32) end
end

M.events = {}
local function on(names, fn)
  for _, n in pairs(names) do local id = defines.events[n]; if id then M.events[id] = fn end end
end
on({"on_built_entity","on_robot_built_entity","on_space_platform_built_entity","script_raised_built","script_raised_revive",
  "on_player_mined_entity","on_robot_mined_entity","on_space_platform_mined_entity","script_raised_destroy","on_entity_died",
  "on_player_rotated_entity","on_player_flipped_entity","on_resource_depleted","on_entity_cloned","on_tower_planted_seed",
  "on_tower_mined_plant"}, on_entity)
on({"on_player_built_tile","on_robot_built_tile","on_space_platform_built_tile","on_player_mined_tile","on_robot_mined_tile",
  "on_space_platform_mined_tile","script_raised_set_tiles"}, on_tiles)
on({"on_chunk_charted"}, on_chart)

local function reply(v) rcon.print(helpers.table_to_json(v)) end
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

local function chunk(surface, cx, cy)
  local out = {x = cx, y = cy, n = {}, t = {}, e = {}, d = {}, w = {}, c = {}}
  if not game.forces.player.is_chunk_charted(surface, {cx, cy}) then out.hidden = true; return out end
  local ids, names = {}, out.n
  local function id(n) local i = ids[n]; if not i then i = #names; names[i + 1] = n; ids[n] = i end; return i end
  local ox, oy, last, run, t = cx * 32, cy * 32, nil, 0, out.t
  local get = surface.get_tile
  for y = oy, oy + 31 do for x = ox, ox + 31 do
    local n = get(x, y).name
    if n == last then run = run + 1 else
      if last then t[#t + 1] = id(last); t[#t + 1] = run end
      last, run = n, 1
    end
  end end
  t[#t + 1] = id(last); t[#t + 1] = run
  for _, e in pairs(surface.find_entities_filtered{area = {{ox, oy}, {ox + 32, oy + 32}}}) do
    local ty, ghost = e.type, false
    if ty == "entity-ghost" then ty, ghost = e.ghost_type, true end
    if not SKIP[ty] then
      local p = e.position
      if p.x >= ox and p.x < ox + 32 and p.y >= oy and p.y < oy + 32 then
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
  end
  for _, d in pairs(surface.find_decoratives_filtered{area = {{ox, oy}, {ox + 32, oy + 32}}}) do
    local o = out.d; o[#o + 1] = id(d.decorative.name); o[#o + 1] = d.position.x; o[#o + 1] = d.position.y; o[#o + 1] = d.amount
  end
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
    for _, w in pairs(t.carriages) do local v = vehicle(w); v.s = w.surface_index; v.sp = r2(t.speed); out.trains[#out.trains + 1] = v end
  end
  for _, s in pairs(game.surfaces) do
    for _, e in pairs(s.find_entities_filtered{type = {"car", "spider-vehicle"}, force = "player"}) do
      local v = vehicle(e); v.s = s.index; out.cars[#out.cars + 1] = v
    end
  end
  return out
end

local function command(name, fn)
  commands.add_command(name, "Live map (server only)", function(ev)
    if ev.player_index then return end
    local ok, err = pcall(fn, ev.parameter or "")
    if not ok then reply{error = tostring(err)} end
  end)
end
function M.add_commands()
  command("lm_state", function() reply(state()) end)
  command("lm_surfaces", function()
    local out = {}
    local f = game.forces.player
    for _, s in pairs(game.surfaces) do if not f.get_surface_hidden(s) then
      local pf = try(function() return s.platform end)
      out[#out + 1] = {i = s.index, name = s.name, seed = s.map_gen_settings.seed, planet = s.planet and s.planet.name or nil, platform = pf and pf.name or nil, at = pf and pf.space_location and pf.space_location.name or nil}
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
    local s, x1, y1, x2, y2 = q:match("^(%d+) (-?%d+) (-?%d+) (-?%d+) (-?%d+)$")
    s = game.surfaces[tonumber(s)]
    local out, f, SIG = {m = {}, g = {}}, game.forces.player, defines.signal_state
    local CH = defines.chain_signal_state
    for cy = tonumber(y1), tonumber(y2) do for cx = tonumber(x1), tonumber(x2) do
      if #out.m < 1500 and f.is_chunk_visible(s, {cx, cy}) then
        local area = {{cx * 32, cy * 32}, {cx * 32 + 32, cy * 32 + 32}}
        for _, e in pairs(s.find_entities_filtered{area = area, type = {"unit", "spider-unit", "segmented-unit", "segment", "construction-robot", "logistic-robot", "combat-robot"}}) do
          local p = e.position
          if p.x >= area[1][1] and p.x < area[2][1] and p.y >= area[1][2] and p.y < area[2][2] then
            out.m[#out.m + 1] = {e.unit_number or 0, e.name, r2(p.x), r2(p.y), r2(try(function() return e.orientation end) or 0)}
          end
        end
        for _, e in pairs(s.find_entities_filtered{area = area, type = {"rail-signal", "rail-chain-signal"}}) do
          local c, v = 0, e.type == "rail-chain-signal" and e.chain_signal_state or nil
          if v then c = v == CH.all_open and 0 or v == CH.partially_open and 2 or 3 else v = e.signal_state; c = v == SIG.open and 0 or v == SIG.closed and 3 or 1 end
          out.g[#out.g + 1] = {e.position.x, e.position.y, c}
        end
      end
    end end
    reply(out)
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
  -- several chunks in one go; the first line says how many people are playing, so the map knows how gentle to be
  command("lm_many", function(q)
    local out = {tostring(#game.connected_players)}
    for i, x, y in q:gmatch("(%d+) (-?%d+) (-?%d+)") do
      local sf = game.surfaces[tonumber(i)]
      out[#out + 1] = sf and helpers.table_to_json(chunk(sf, tonumber(x), tonumber(y))) or ""
    end
    rcon.print(table.concat(out, "\n"))
  end)
  command("lm_dirty", function()
    local out = {}
    for k in pairs(store().dirty) do out[#out + 1] = k end
    store().dirty = {}
    rcon.print(table.concat(out, ";"))
  end)
  command("lm_end", function() rcon.print("lm_end") end)
end
return M

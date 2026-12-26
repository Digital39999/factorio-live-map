# How it works inside

| Part | What it does |
|---|---|
| [`game/livemap.lua`](../game/livemap.lua) | Script inside the save. Only answers the server console, and only reads. |
| [`server/app.py`](../server/app.py) | Asks the game what changed, remembers explored chunks, pushes changes to browsers. |
| [`web/map.js`](../web/map.js) | Draws everything with WebGL 2. No libraries. |
| [`tools/build_sprites.py`](../tools/build_sprites.py) | Picks the right pictures out of the game and its mods and packs them into sheets. |
| [`tools/build_gui.py`](../tools/build_gui.py) | Takes the game's window skin, fonts, icons, names and wording for the windows. |
| [`web/windows.js`](../web/windows.js) | The windows and overlays. A window is only asked for while somebody has it open, and any number of viewers cost the game no more than one. |
| [`tools/patch_save.py`](../tools/patch_save.py) | Puts the script into a save. |

## What is asked, and how often

| What | How often |
|---|---|
| Players, trains, vehicles | about 4 times a second |
| Enemies, robots, signals | up to 3 times a second, only for the area a browser shows, only where the force has vision |
| Alt mode | every 8 seconds or so, only the part somebody looks at with alt mode on |
| What mods draw | every 0.8 seconds, only while somebody is zoomed in. Read from the game's own list of script drawings, so it works for any mod. Pictures over 640 pixels, such as whole planets, are left out |
| Panel of a clicked thing | fixed facts come from `about.json`, made by setup; the game is only asked while the panel of a building is open |
| Space map, and the box of a platform in the list | nothing extra: it uses the list of platforms, only while the window is open or the mouse is on a platform |
| Planet and stars behind a platform | nothing: drawn in the browser from the game's planet pictures. The game's script is only asked where the platform is |
| Asteroids and fish | together with enemies, only where somebody is zoomed in. Stompers and strafers are drawn without their legs, which are separate moving parts |
| Changed chunks | once a second, in pieces of 8 × 8 tiles while people play |
| Tags and station names | every 2 seconds |
| Numbers | every 3 seconds |

## What it costs the game

Factorio runs every command on the server and on each player's own computer, so a slow one is felt by everybody. Each command therefore reports how long it really took, and the map waits long enough afterwards to stay under 0.5% of the game's time while people play. Player positions are the only thing that does not wait; they take about 0.05 ms. If the game drops below 54 updates a second, everything else stops until it has recovered. The number of people looking at the map makes no difference to this limit.

With nobody online Factorio pauses itself (`auto_pause`), but every command still moves the paused world one step. So the map asks each thing once, keeps the answers, and only checks every 10 seconds whether somebody has joined, or sooner if Factorio gets busier.

A window somebody just opened goes first in line; what is already open refreshes when its turn comes. For the search the map reads what machines make and chests hold about once an hour per square, always last in line, and answers searches from memory.

What admins switch off with `/livemap` is stored in the save. The map notices within a second and stops asking for it.

A separate mod would not be faster: its code runs on the same main thread as this script, and every player would need to install it.

The last answers are also kept in `cache/world.sqlite`, next to the map itself. After a restart of the map, or while the game server is off, everybody still sees the last known state: power, research, trains, platforms and the numbers.

The first time, the map reads everything discovered, whether or not anybody has the page open. That took about a minute for 2,500 chunks on an empty server, and is slower while people play so the game stays smooth. It is remembered in `cache/`, so later starts show everything at once. With no browser open only changed chunks are asked for.

## Zoom

Close in, every building is its own sprite. Further out, areas of 16 × 16 chunks are drawn once with the same sprites and then shown as one picture. Opening the page starts this for everything discovered on the planet, nearest to the screen first, and all of it stays loaded at every zoom. Phones are the exception: they keep the pictures but let go of far away details, or the browser would run out of memory. A planet of about 3,000 chunks takes around 10 seconds; map colours show until an area is ready. Sprite sheets load at half size and switch to full size only when you are very close.

## Settings

From the environment, or from `config.json`; the environment wins.

| Environment | `config.json` | Default |
|---|---|---|
| `RCON_HOST` | `rcon_host` | `127.0.0.1` |
| `RCON_PORT` | `rcon_port` | `27015` |
| `RCON_PASSWORD` or `RCON_PASSWORD_FILE` | `rcon_password` | |
| `WEB_HOST` | `web_host` | `127.0.0.1` |
| `WEB_PORT` | `web_port` | `8090` |
| `EXTRAS` | | `on`; `off` disables alt mode, the windows and the overlays |

For Docker, `.env` takes `FACTORIO_DATA` and `MAP_PORT`.

## Not drawn

Items on belts, moving belts, working machine animations, spidertron legs, the joints between cargo bays, shadows and railings of elevated rails, and the exact variation of some ground details. The map is always in daylight.

## Factorio's CPU and memory

Read from the game's own process. 100% is one full processor core, and the game does most of its work on one. In Docker the map needs `pid: host` to see that process; remove the line and only those two numbers disappear.

## When something is wrong

| You see | Do |
|---|---|
| “Game server is offline” | Check that the server runs and that the RCON password matches. |
| An empty map | The script is not in the save. Run the patch step again with the server stopped. |
| Alt mode shows nothing | Zoom in; the button says so when you are too far out. |
| A building is missing | It comes from a mod that setup did not see. Run setup with the server's mods. |
| Old colours or shapes after an update | Run setup again and copy `cache/sprites`. |

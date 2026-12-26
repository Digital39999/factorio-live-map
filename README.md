<div align="center">

# Factorio Live Map

**Your Factorio world in the browser, live, with the game's real graphics.**

![A base seen up close](docs/base.jpg)

</div>

Zoom from the whole planet down to a single inserter. Players walk, trains drive and new buildings appear about a second after they are built. Works with Space Age and with mods, and players install nothing.

## What you see

| | |
|---|---|
| **Real graphics, always sharp** | Sprites from your own game and mods at every zoom. The whole discovered planet loads by itself and stays loaded. |
| **Players** | In their own colour, with their name. Click one to follow. |
| **Every world** | Nauvis, Vulcanus, Fulgora, Gleba, Aquilo and your space platforms. |
| **Things that move** | Trains, vehicles, robots and enemies, plus rail signals in their current state. |
| **Alt mode** | Recipes, modules, chest and wagon contents, fluids in pipes, flow arrows, filters, ammo and science packs, placed where the game puts them. Press Alt while zoomed in. |
| **Small things** | Fluid behind pipe and tank windows, combinator screens, display panel text, turrets that aim and the agricultural tower's crane. |
| **Circuits** | Red and green wires, and the signals on them when you click a building. |
| **Click any building** | What it does, what is inside, its energy, fluids and signals. |
| **The game's own windows** | Production, kills, electric network, technologies, trains, space platforms and what every robot network holds, with the game's skin, fonts and icons. Look, don't touch: nothing can be changed from the map. |
| **Search** | `Ctrl` + `F` finds buildings, items, players, stations and technologies, and marks where things stand, are made or are stored. |
| **Alerts and events** | The game's alerts on the map, and a list of losses, research, rockets and who came or left. |
| **Map view** | Prefer the game's flat map colours when zoomed out? Press Map. Off by default. |
| **Map overlays** | Pollution, turret coverage and logistic networks. |
| **Names** | Map tags and train stations. |
| **Numbers** | Play time, evolution, kills, pollution, the game's speed (so you can see lag), the CPU and memory of Factorio and of the map, and the share of the game's time the map takes. Off until you press Stats. |

**It never shows more than the game does.** Unexplored land is not sent to the browser at all. Enemies and robots appear only where a radar or a player sees them. A player who hides on the game's map is hidden here too.

![The whole planet, zoomed out](docs/planet.jpg)

Click any **electric pole** for its network, just like in the game:

![The electric network window](docs/power.jpg)

Click a **train** to follow it and see its route, stops and cargo. The small panel in the corner opens the rest:

![The technology window](docs/tech.jpg)

![Pollution and turret coverage](docs/overlays.jpg)

Everything can be switched on and off for yourself with the **list button** in the corner panel. Circuit wires start switched off:

![Circuit wires, combinator screens and the signals of one combinator](docs/circuits.jpg)

Press **Stats** when you want the numbers:

![The base with the numbers shown](docs/stats.jpg)

## Install

You need Docker on the server, and once a Windows or Linux computer with the full game and [Python 3.11+](https://www.python.org/downloads/).

**1. Prepare the graphics**, on the computer with the game. On Windows double-click `setup.bat`. Elsewhere:

```
pip install -r requirements.txt
python setup.py
```

It finds the game and your mods by itself and takes a minute or two. Use the same mods as the server; if they are somewhere else, add `--mods path/to/mods`.

**2. Copy this folder to the server**, with `cache/sprites` in it. [`docker-compose.yml`](docker-compose.yml) holds a Factorio server and the map. If your server's `data` folder is elsewhere, say where:

```
echo FACTORIO_DATA=/path/to/factorio/data > .env
```

**3. Add the map script to your save**, once, while the server is stopped:

```
docker compose stop factorio
docker compose run --rm patch
docker compose up -d
```

Open `http://your-server:8090`. That's it.

> Already have your own compose file? Copy the `map` and `patch` parts into it. The map finds the RCON password by itself.

**It stays out of the game's way.** While people play, the map may use at most 0.2% of the game's time, and it pauses if the game falls behind.

**Admins choose what visitors see.** Type `/livemap` in the game and tick what the map may show. What is switched off is not asked from the game at all. Chat starts switched off, because anyone who can open the page could read it.

Set `EXTRAS: "off"` on the map to switch alt mode, search, the windows and the overlays off for everyone.

> Start it the first time while nobody is playing. It then reads the whole world in about a minute instead of slowly.

<details>
<summary><b>Without Docker</b></summary>

1. Run `setup.bat` or `python setup.py`.
2. Stop the server and run `python tools/patch_save.py path/to/save.zip`.
3. Start the server with `--rcon-bind 127.0.0.1:27015 --rcon-password something`, and put the same password in `config.json`.
4. Run `start.bat`, or `python server/app.py`, and open http://127.0.0.1:8090.

</details>

## How it works

![How the parts fit together](docs/how-it-works.svg)

More in [docs/technical.md](docs/technical.md).

## Good to know

- **Achievements** are switched off in a save with the map script, as with any script.
- **Coming from Chartorio?** The patch step takes its script out of the save, so the two don't work twice. Stop its bridge too.
- **Your save** is backed up next to itself as `save.zip.before-livemap` before anything is changed.
- **After a game or mod update**, run setup again and copy `cache/sprites` over.
- **There is no login.** Anyone who can open the page sees the map. Keep it in your own network, use Tailscale, or put a proxy with a password in front.
- **The graphics belong to Wube Software.** They are made from your own copy, stay in `cache/`, and are never part of this repository. Don't share that folder.
- **Moving:** drag, scroll, pinch, `WASD` or arrows, `+` and `-`. The address in the browser always points to what you are looking at, so you can send it to a friend.

## License

[GPL-3.0](LICENSE). It covers the code. The game's graphics, also where they appear in the pictures above, belong to Wube Software. The icons on the Map, Alt and Stats buttons are from [Lucide](https://lucide.dev) (ISC license).

This is a fan project, not made or supported by Wube Software.

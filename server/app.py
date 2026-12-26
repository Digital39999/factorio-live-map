"""Live map server: asks Factorio what changed over RCON and pushes it to browsers.  Run: python server/app.py"""
import asyncio, collections, contextvars, glob, hashlib, heapq, gzip, io, json, os, re, sqlite3, sys, time
import numpy as np
import psutil
from aiohttp import web, WSMsgType
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rcon import Rcon
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def config():
    p = os.path.join(ROOT, 'config.json'); c = json.load(open(p)) if os.path.exists(p) else {}; env = os.environ.get
    f = env('RCON_PASSWORD_FILE')
    pw = env('RCON_PASSWORD') or (open(f).read().strip() if f and os.path.exists(f) else None) or c.get('rcon_password')
    if not pw: sys.exit('No RCON password. Set it in config.json, or RCON_PASSWORD / RCON_PASSWORD_FILE.')
    return {'rcon_host': env('RCON_HOST') or c.get('rcon_host', '127.0.0.1'), 'rcon_port': int(env('RCON_PORT') or c.get('rcon_port', 27015)), 'rcon_password': pw,
            'web_host': env('WEB_HOST') or c.get('web_host', '127.0.0.1'), 'web_port': int(env('WEB_PORT') or c.get('web_port', 8090))}
CFG = config()
if not os.path.exists(ROOT + '/cache/sprites/sprites.json'): sys.exit('No graphics yet. Run setup on a computer that has the game, then copy cache/sprites here.')
# How much of the game's time the map may use. Every command also runs on each player's own computer, so while people
# play it stays at 0.5 % at most, and everything except player positions stops when the game itself falls behind.
SHARE, SHARE_EMPTY = .005, .5
ALT = {'assembling-machine', 'furnace', 'rocket-silo', 'container', 'logistic-container', 'infinity-container', 'inserter', 'splitter', 'storage-tank', 'beacon',
       'linked-container', 'lane-splitter', 'loader', 'loader-1x1', 'lab', 'pump', 'valve', 'boiler', 'generator', 'fusion-reactor', 'fusion-generator', 'offshore-pump', 'thruster',
       'mining-drill', 'ammo-turret', 'artillery-turret', 'fluid-turret', 'display-panel', 'straight-rail'}
LOOK = {'pipe', 'infinity-pipe', 'storage-tank', 'arithmetic-combinator', 'decider-combinator', 'selector-combinator', 'display-panel'}      # things that show what is inside
CIRC = {'electric-pole', 'arithmetic-combinator', 'decider-combinator', 'selector-combinator', 'constant-combinator', 'inserter', 'power-switch', 'train-stop', 'lamp', 'roboport', 'storage-tank', 'logistic-container', 'container', 'display-panel', 'programmable-speaker', 'accumulator'}
PLAIN = {'tree', 'plant', 'cliff', 'simple-entity', 'fish', 'optimized-decorative'}      # never searched for
# EXTRAS=off switches off alt mode for everybody; the game is then never asked for it
EXTRAS = (os.environ.get('EXTRAS') or 'on').strip().lower() not in ('off', '0', 'false', 'no')
MAX_VIEWERS = 200
REG = 16   # chunks per overview picture side
# Windows and overlays: how many numbers each one takes, and how often it is read while somebody has it open
WINDOWS = {'power': (4, 1.5), 'graph': (4, 5), 'research': (0, 2), 'techs': (0, 25), 'trains': (0, 2), 'train': (1, 1), 'platforms': (0, 2), 'pollution': (1, 20), 'marks': (1, 2),
           'entity': (3, 1), 'nets': (1, 5), 'net': (2, 3), 'prod': (3, 3), 'pgraph': (3, 6), 'alerts': (0, 3), 'log': (0, 1), 'drawn': (1, .8), 'grid': (1, 3)}
# which of the game's settings (/livemap) switches each of them off
NEEDS = {'power': 'power', 'graph': 'power', 'research': 'research', 'techs': 'research', 'trains': 'trains', 'train': 'trains', 'platforms': 'platforms', 'pollution': 'pollution', 'marks': 'cover',
         'entity': 'entity', 'nets': 'networks', 'net': 'networks', 'prod': 'production', 'pgraph': 'production', 'alerts': 'alerts', 'log': 'log', 'drawn': 'drawn', 'grid': 'power'}
TURRETS = {'ammo-turret', 'electric-turret', 'fluid-turret', 'artillery-turret'}
def windows(v):
    out = []
    for k, *a in v or []:
        if len(out) > 11 or k not in WINDOWS or len(a) != WINDOWS[k][0] or not all(isinstance(q, (int, float)) and abs(q) < 3e6 for q in a): raise ValueError
        if k in ('power', 'graph') and int(a[3]) not in range(1, 10): raise ValueError
        if k in ('prod', 'pgraph') and not (int(a[1]) in range(1, 6) and int(a[2]) in range(1, 10)): raise ValueError
        out.append((k, *[int(q) if k not in ('power', 'graph', 'entity') or i != 1 and i != 2 else round(float(q), 2) for i, q in enumerate(a)]))
    return out

COLORS = range(18)      # the game's graphs have 18 line colours
RANK = contextvars.ContextVar('rank', default=1)      # 0 = a window somebody just opened: next in line
class Line:      # a lock where the lowest rank goes first, and first come first served within a rank
    def __init__(s): s.held, s.q, s.n = False, [], 0
    async def acquire(s):
        if not s.held: s.held = True; return
        f = asyncio.get_running_loop().create_future(); s.n += 1; heapq.heappush(s.q, (RANK.get(), s.n, f))
        try: await f
        except asyncio.CancelledError:
            if f.done() and not f.cancelled(): s.release()
            raise
    def release(s):
        while s.q:
            f = heapq.heappop(s.q)[2]
            if not f.done(): f.set_result(None); return
        s.held = False
class Gone(Exception): pass      # the game is off and this was never asked before
class World:
    def __init__(s):
        s.sp = json.load(open(ROOT + '/cache/sprites/sprites.json'))
        s.rcon = Rcon(CFG['rcon_host'], CFG['rcon_port'], CFG['rcon_password'])
        s.live = Rcon(CFG['rcon_host'], CFG['rcon_port'], CFG['rcon_password'])     # its own line, so players never wait for map parts
        s.surfaces, s.chunks, s.todo, s.clients, s.regions, s.online, s.busy = [], {}, {}, {}, {}, False, 0.0
        s.wake = asyncio.Event()
        s.db = sqlite3.connect(ROOT + '/cache/world.sqlite'); s.db.execute('create table if not exists c(k text primary key, gz blob)'); s.db.execute('create table if not exists last(k text primary key, t int, v text)')
        s.seed, s.fresh, s.proc = None, True, None
        s.ups, s.spent, s.me = None, collections.deque([(time.time(), 0.0)]), psutil.Process(); s.me.cpu_percent()      # game speed, time taken from the game so far, this process
        s.playing, s.slow, s.free, s.turn, s.only, s.cost, s.ahead = 1, False, 0.0, Line(), set(), {}, 0
        s.alts, s.looks, s.circ, s.told = set(), set(), set(), set()
        s.names, s.uses, s.swept = {}, {}, {}      # for the search: buildings by chunk; recipes and goods by square; when a square was read
        s.may, s.rev, s.logged = json.loads(s.db.execute("select v from last where k='lm_config'").fetchone()[0]) if s.db.execute("select v from last where k='lm_config'").fetchone() else {'chat': False}, None, None
        s.marks, s.shown = {}, {}
        s.frozen, s.hold, s.memo = False, False, {}
        # the last answer to every question, with the game's time: it is what everybody sees while the game is paused or off
        s.last = {k: (t, v) for k, t, v in s.db.execute('select k, t, v from last')}; s.unsaved, s.listed, s.same = set(), set(), False
        s.last = {k: q for k, q in s.last.items() if q[1] or not k.startswith('lm_')}      # older versions kept answers that had got lost
        s.tick = s.before = s.last['tick'][0] if 'tick' in s.last else -10**9; s.whole = s.last.get('tick', (0, ''))[1] == 'read'
        if 'lm_surfaces' in s.last: s.settle(json.loads(s.last['lm_surfaces'][1]))
    def remember(s, cmd, text):
        s.last.pop(cmd, None); s.last[cmd] = (s.tick, text); s.unsaved.add(cmd)
        if len(s.last) > 3000: old = next(iter(s.last)); del s.last[old]; s.unsaved.add(old)
    def forget(s, cmd):
        if s.last.pop(cmd, None): s.unsaved.add(cmd)
    def save(s):
        if not s.unsaved: return
        for k in s.unsaved:
            if k in s.last: s.db.execute('insert or replace into last values(?,?,?)', (k, *s.last[k]))
            else: s.db.execute('delete from last where k=?', (k,))
        s.unsaved.clear(); s.db.commit()
    async def keep(s):
        try:
            while True: await asyncio.sleep(10); s.save()
        finally: s.save()
    def settle(s, sf):
        seed = next((q['seed'] for q in sf if q['i'] == 1), 0)
        if seed != s.seed:
            if s.seed is not None: s.unsaved |= set(s.last); s.last, s.same = {}, False      # another world
            s.seed, s.chunks, s.regions, s.todo, s.surfaces, s.marks, s.shown, s.listed, s.names, s.uses, s.swept = seed, {}, {}, {}, [], {}, {}, set(), {}, {}, {}
            for q in (s.alts, s.looks, s.circ): q.clear()
            for k, gz in s.db.execute('select k, gz from c where k like ?', (f'{seed}:%',)): s.digest(tuple(map(int, k.split(':')[1:])), gz)
        sf = [{k: v for k, v in q.items() if k != 'seed'} for q in sf]; new = sf != s.surfaces; s.surfaces = sf; return new
    async def ask(s, cmd, now=False, later=False):
        """Every question to the game goes through here. It pays for its cost with a pause before the next one."""
        if not s.online and cmd != 'lm_dirty':
            if cmd in s.last: return s.last[cmd][1]
            raise Gone(cmd)
        while s.hold and cmd != 'lm_dirty': await asyncio.sleep(.05)
        memo = s.memo if s.frozen and cmd.split()[0] not in ('lm_dirty', 'lm_many', 'lm_part') else None
        if memo is not None and cmd in memo: return memo[cmd]
        if now: raw = await s.live.call(cmd)
        else:
            t = time.time()
            while later and s.ahead and time.time() - t < 1: await asyncio.sleep(.01)      # what people look at goes first
            s.ahead += not later
            try: await s.turn.acquire()
            finally: s.ahead -= not later
            try:
                while s.slow or time.time() < s.free: await asyncio.sleep(.5 if s.slow else max(.001, s.free - time.time()))
                raw = await s.rcon.call(cmd)
            finally: s.turn.release()
        if not raw: raise RuntimeError(f'{cmd[:60]}: no answer')      # there is always at least the cost
        text, _, cost = raw.rpartition('#')
        if text.startswith('{"error"'): raise RuntimeError(f'{cmd}: {text.strip()}')
        ms = float(re.search(r'[\d.]+', cost)[0]) if cost else 5
        s.free = max(s.free, time.time()) + ms / 1000 / (SHARE if s.playing else SHARE_EMPTY)
        q = s.cost.setdefault(cmd.split()[0], [0, 0, 0]); q[0] += 1; q[1] += ms; q[2] = max(q[2], ms)
        if memo is not None:
            if len(memo) > 5000: memo.clear()
            memo[cmd] = text.strip()
        if cmd.split()[0] not in ('lm_dirty', 'lm_many', 'lm_part', 'lm_live', 'lm_chunks') and not later: s.remember(cmd, text.strip())
        return text.strip()
    def thaw(s): s.frozen, s.hold, s.memo, s.ups = False, False, {}, None
    async def rest(s):
        """With nobody online the game pauses itself, but every command, whatever it does, still moves the world one step.
        So a paused world is asked once and the answers are kept. Only every 10 seconds, or as soon as Factorio
        gets busier, the map checks whether somebody has joined."""
        base = old = None; p = s.factorio()
        for _ in range(10):
            await asyncio.sleep(1)
            try: now = sum(p.cpu_times()[:2]) if p else None
            except psutil.Error: s.proc = p = now = None
            if now is not None and old is not None:
                used = now - old
                if base is not None and used > base * 2 + .05: return
                base = used if base is None else min(base, used)
            old = now
    async def send(s, msg, surface=None):
        text = json.dumps(msg, separators=(',', ':'))
        await asyncio.gather(*[s.push(ws, text) for ws, c in list(s.clients.items()) if surface in (None, c['s'])])
    async def push(s, ws, text):      # somebody with a stuck connection is dropped, so nobody else waits for them
        try: await asyncio.wait_for(ws.send_str(text), 3)
        except Exception:
            if s.clients.pop(ws, None) and ws._req and ws._req.transport: ws._req.transport.abort()
    def digest(s, key, gz):
        """Keeps the packed chunk, its ground colours, and coloured boxes for the overview."""
        d = json.loads(gzip.decompress(gz)); n = d['n']; t = d['t'] or []
        ids, runs = t[0::2], t[1::2]
        ground = np.repeat(np.array([s.sp['tiles'].get(n[i], {}).get('c', [0, 0, 0]) for i in ids], np.uint8).reshape(-1, 3), runs, axis=0)
        boxes = []
        for e in d['e'] or []:
            name = n[e[0]]; c = s.sp['colors'].get(name)
            if not c: continue
            b = s.sp['boxes'].get(name, [-.5, -.5, .5, .5])
            if e[3] in (4, 12): b = [b[1], b[0], b[3], b[2]]
            x0, y0 = int(np.floor(e[1] + b[0] + .2)), int(np.floor(e[2] + b[1] + .2)); x1, y1 = int(np.ceil(e[1] + b[2] - .2)), int(np.ceil(e[2] + b[3] - .2))
            boxes.append((x0, y0, max(x1, x0 + 1), max(y1, y0 + 1), c, .4 if s.sp['types'].get(name) == 'tree' else 1))
        for known, kinds in ((s.alts, ALT), (s.looks, LOOK), (s.circ, CIRC)):
            cells = {(key[0], int(e[1] // 16), int(e[2] // 16)) for e in d['e'] or [] if s.sp['types'].get(n[e[0]]) in kinds}
            known.difference_update({(key[0], key[1] * 2 + a, key[2] * 2 + b) for a in (0, 1) for b in (0, 1)} - cells); known |= cells
        kinds = [(s.sp['types'].get(n[e[0]]), e) for e in d['e'] or [] if not e[5]]
        s.marks[key] = ([[n[e[0]], e[1], e[2], e[3]] for t, e in kinds if t in TURRETS or t == 'roboport'], [(e[1], e[2], n[e[0]]) for t, e in kinds if t == 'electric-pole'])
        found = {}
        for e in d['e'] or []:
            if s.sp['types'].get(n[e[0]]) not in PLAIN and n[e[0]] in s.sp['ents']: q = found.setdefault(n[e[0]], [e[1], e[2], 0]); q[2] += 1
        s.names[key] = found
        old = s.chunks.get(key)
        s.chunks[key] = (gz, ground.reshape(32, 32, 3) if len(ground) == 1024 else None, boxes, (old[3] + 1) if old else int(time.time()))
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1): s.regions.pop((key[0], (key[1] + dx) // REG, (key[2] + dy) // REG), None)
    def region(s, sf, rx, ry):
        k = (sf, rx, ry)
        if k in s.regions: return s.regions[k]
        if not any((sf, x, y) in s.chunks for x in range(rx * REG, rx * REG + REG) for y in range(ry * REG, ry * REG + REG)): return None
        N = REG * 32; im = np.zeros((N, N, 4), np.uint8); ox, oy = rx * N, ry * N; around = []
        for cy in range(ry * REG - 1, ry * REG + REG + 1):
            for cx in range(rx * REG - 1, rx * REG + REG + 1):
                c = s.chunks.get((sf, cx, cy))
                if not c or c[1] is None: continue
                around.append(c[2]); x, y = cx * 32 - ox, cy * 32 - oy
                if 0 <= x < N and 0 <= y < N: im[y:y + 32, x:x + 32, :3] = c[1]; im[y:y + 32, x:x + 32, 3] = 255
        for bs in around:
            for x0, y0, x1, y1, c, a in bs:
                x0, x1, y0, y1 = max(x0 - ox, 0), min(x1 - ox, N), max(y0 - oy, 0), min(y1 - oy, N)
                if x0 < x1 and y0 < y1: im[y0:y1, x0:x1, :3] = c if a == 1 else im[y0:y1, x0:x1, :3] * (1 - a) + np.array(c) * a
        b = io.BytesIO(); Image.fromarray(im).save(b, 'PNG', compress_level=3); s.regions[k] = b.getvalue(); return s.regions[k]
    async def refresh_surfaces(s):
        changed = s.settle(json.loads(await s.ask('lm_surfaces'))); ids = {q['i'] for q in s.surfaces}; new = ids - s.listed
        for i in new:
            for c in filter(None, (await s.ask(f'lm_chunks {i}')).split(';')):
                k = (i, *map(int, c.split(',')))
                if k not in s.chunks or not s.same: s.todo.setdefault(k, 1)      # nothing to check again if the world has not moved
        s.listed, s.same = ids, False
        if new: s.wake.set()
        if changed or new: await s.send({'type': 'surfaces', 'surfaces': s.surfaces})
    async def poll(s):
        last, seen, said, runs = 0, None, None, False
        while True:
            try:
                head, *d = (await s.ask('lm_dirty', True)).split(';'); tick, s.playing, rev, logged = (*map(int, head.split()), 0, 0)[:4]; t = time.time(); s.tick = tick
                if s.playing or s.before is not None and not 0 <= tick - s.before < 120: s.forget('pause')      # the world has moved on
                if s.before is not None: s.same, s.before = s.whole and 0 <= tick - s.before < 120, None
                s.remember('tick', 'read' if s.listed and not (s.todo or d) else '')
                if not s.online: s.online, said = True, None; print('Connected to Factorio', flush=True); await s.send({'type': 'online', 'v': True})
                if s.playing: runs = False
                else: s.slow = False
                if s.frozen and (s.playing or (tick - seen[1]) / (t - seen[0]) > 45): s.thaw(); seen = None
                elif s.hold:
                    s.hold = False; s.frozen = not s.playing and (tick - seen[1]) / (t - seen[0]) < 25; runs = not s.frozen
                    if s.frozen:      # everything asked since this pause began is still true, also after the map itself was restarted
                        if 'pause' not in s.last: s.remember('pause', '')
                        s.memo = {k: v for k, (at, v) in s.last.items() if at >= s.last['pause'][0] and k.startswith('lm_')}
                    else: s.forget('pause')
                if s.frozen: seen = (t, tick)
                if seen and t - seen[0] >= 3:
                    s.ups = ups = (tick - seen[1]) / (t - seen[0]); s.slow = bool(s.playing) and ups < (57 if s.slow else 54); seen = (t, tick)
                seen = seen or (t, tick)
                for q in d:
                    *k, kind = map(int, q.split(':')); k = tuple(k)
                    if kind == 1 and k in s.chunks and (k not in s.todo or k in s.only): s.only.add(k)
                    else: s.only.discard(k)
                    s.todo[k] = 0     # 0 = just changed, goes first
                if d: s.wake.set()
                if rev != s.rev: await s.settings(rev)
                if logged != s.logged: s.logged = logged; s.shown.pop(('log',), None); s.memo.pop('lm_log', None)
                if not s.slow and time.time() - last > 15: await s.refresh_surfaces(); last = time.time()
                if not (s.playing or s.frozen or runs): seen, s.hold = (t, tick), True      # nobody online: is the game paused?
            except asyncio.CancelledError: raise
            except Exception as e:
                s.thaw(); seen, runs = None, False
                if repr(e) != said: said = repr(e); print('Factorio server not reachable:', said[:300], flush=True)
                if s.online: s.online = False; await s.send({'type': 'online', 'v': False})
                await asyncio.sleep(3)
            await (s.rest() if s.frozen else asyncio.sleep(1))
    def ok(s, k): return s.may.get(k, k != 'chat')
    async def settings(s, rev):
        """What an admin allows with /livemap in the game. Switched off parts are neither shown nor asked for."""
        s.memo.pop('lm_config', None)
        try: s.may = json.loads(await s.ask('lm_config'))
        except RuntimeError: pass      # a save with an older script
        s.rev = rev; await s.send({'type': 'extras', 'v': EXTRAS, 'may': s.may})
        for k in [k for k in s.shown if k[0] == 'log']: s.shown.pop(k)
    async def positions(s):
        while True:
            rest = .2
            if s.clients:
                try:
                    st = json.loads(await s.ask('lm_state', True)); st['type'] = 'state'
                    if not s.online or not s.ok('players'): st['players'] = []
                    if not s.ok('trains'): st['trains'] = []
                    await s.send(st); n, ms, _ = s.cost.get('lm_state', (1, 0, 0)); rest = 1 if s.slow or not s.online else min(1, max(.2, ms / n / 1000 / SHARE / .4))     # many trains: a little less often
                except asyncio.CancelledError: raise
                except Exception: await asyncio.sleep(1)
            await asyncio.sleep(rest)
    async def squares(s, kind, flag, known, gap, part=None):
        """Alt mode, wires, pipes and screens: only the squares somebody is looking at from close by, the longest waiting ones first."""
        each, cmd, last = .5, 'lm_' + kind, {}
        while True:
            now, want, fresh = time.time(), {}, set()
            for ws, c in s.clients.items() if not part or s.ok(part) else ():
                if flag not in c.get('f', '') or not c.get('v'): continue
                x0, y0, x1, y1 = c['v']
                for y in range(y0 * 2, min(y1, y0 + 20) * 2 + 2):
                    for x in range(x0 * 2, min(x1, x0 + 20) * 2 + 2):
                        k = (c['s'], x, y)
                        if k not in known: continue
                        new = (k, ws, kind) not in s.told
                        if new: fresh.add(ws)
                        if new or now - last.get(k, 0) > gap: want.setdefault(k, []).append(ws)
            for ws, c in list(s.clients.items()):      # the page shows a loading sign until everything in view has come once
                if (ws in fresh) != (kind in c['busy']): (c['busy'].add if ws in fresh else c['busy'].discard)(kind); await s.push(ws, '{"type":"busy","k":"%s","v":%s}' % (kind, 'true' if ws in fresh else 'false'))
            if not want or not s.online: await asyncio.sleep(.1); continue
            due = lambda k: last.get(k, 0)
            first = min(want, key=due); near = (k for k in want if k[0] == first[0])
            ks = heapq.nsmallest(max(1, min(12, int(1.5 / each))), near, key=due)
            try:
                before = s.cost.get(cmd, [0, 0])[1]
                raw = (await s.ask(f'{cmd} {first[0]}' + ''.join(' %d %d' % k[1:] for k in ks))).split('\n')
                each = max(.02, each * .7 + (s.cost.get(cmd, [0, 0])[1] - before) / len(ks) * .3); out, now = {}, time.time()
                for k, r in zip(ks, raw):
                    last[k] = now
                    if kind == 'alt': s.index(k, r)
                    for ws in want[k]: s.told.add((k, ws, kind)); out.setdefault(ws, []).append('[%d,%d,%s]' % (*k[1:], r))
                await asyncio.gather(*[s.push(ws, '{"type":"%s","s":%d,"c":[%s]}' % (kind, first[0], ','.join(v))) for ws, v in out.items()])
                if len(last) > 20000: last.clear()
                if len(s.told) > 50000: s.told.clear()
            except asyncio.CancelledError: raise
            except Gone: await asyncio.sleep(1)
            except Exception as e: print('Reading', kind, repr(e)[:200], flush=True); await asyncio.sleep(1)
    def index(s, k, raw):      # what machines make and chests hold, for the search
        got = {}
        for e in json.loads(raw):
            if e[2] in (0, 1):
                for q in e[3:]: g = got.setdefault((e[2], q), [e[0], e[1], 0]); g[2] += 1
        s.uses[k] = got; s.swept[k] = time.time()
    async def sweep(s):
        """Reads every machine once in a while so the search knows what is made where. Always last in line."""
        while True:
            await asyncio.sleep(1.5 if s.playing else .2)
            if not EXTRAS or not s.online or s.slow or any(k not in s.chunks for k in s.todo) or not s.ok('search') or s.hold: continue
            now = time.time(); k = min(s.alts, key=lambda k: s.swept.get(k, 0), default=None)
            if k is None or now - s.swept.get(k, 0) < 3600 or s.frozen and k in s.swept: await asyncio.sleep(5); continue
            try: s.index(k, await s.ask('lm_alt %d %d %d' % k, later=True))
            except asyncio.CancelledError: raise
            except Exception: s.swept[k] = now; await asyncio.sleep(3)
    def find(s, sf, name):
        """Where something stands, is made or is stored. Answered from what the map already knows, the game is not asked."""
        out = {'b': [q for k, v in s.names.items() if k[0] == sf and (q := v.get(name))], 'm': [], 'c': []}
        for k, v in s.uses.items():
            if k[0] != sf: continue
            for (kind, n), q in v.items():
                if n[2:] == name and n[:2] == 'r:': out['m'].append(q)
                elif kind == 1 and n == name or kind == 0 and n == 'f:' + name: out['c'].append(q)
        return {k: sorted(v, key=lambda q: -q[2])[:1500] for k, v in out.items()}
    async def look(s, k):
        """What one window shows, as text."""
        kind, *a = k
        if kind == 'grid': return json.dumps([[n, x, y] for q, v in s.marks.items() if q[0] == a[0] for x, y, n in v[1]], separators=(',', ':'))
        if kind == 'marks': return json.dumps([m for q, v in s.marks.items() if q[0] == a[0] for m in v[0]], separators=(',', ':'))
        if kind == 'pollution':
            blocks, out = {(x // 12, y // 8) for f, x, y in s.chunks if f == a[0]}, []
            for x, y in sorted(blocks): out += json.loads(await s.ask(f'lm_pollution {a[0]} {x * 12} {y * 8} {x * 12 + 11} {y * 8 + 7}'))
            return json.dumps(out, separators=(',', ':'))
        if kind == 'log':
            l = json.loads(await s.ask('lm_log'))
            return json.dumps([q for q in l or [] if s.ok('chat' if q['k'] == 'chat' else 'log')], separators=(',', ':'))
        if kind == 'pgraph':
            now = s.shown.get(('prod', *a)); out = [{}, {}]
            if not now or a[2] == 9: return ''
            for i, l in enumerate(json.loads(now[1]).get('lists') or []):
                names = [q[0] for q in sorted(l or [], key=lambda q: -q[1])[:len(COLORS)]]; out[i] = {q: [] for q in names}
                for n in range(0, len(names), 3):
                    for p in (1, 151):
                        got = json.loads(await s.ask(f"lm_pflow {a[0]} {a[1]} {a[2]} {('input', 'output')[i]} {p} {p + 149} 3 {' '.join(names[n:n + 3])}"))
                        for q, r in zip(names[n:n + 3], got): out[i][q] += r
            return json.dumps(out, separators=(',', ':'))
        if kind == 'techs': return '{' + ','.join(t for t in [(await s.ask(f'lm_techs {i}'))[1:-1] for i in range(8)] if t) + '}'
        if kind in ('power', 'graph'):
            poles = [p for q, v in s.marks.items() if q[0] == a[0] for p in v[1]]
            if not poles: return '{"gone":true}'
            x, y, _ = min(poles, key=lambda p: (p[0] - a[1]) ** 2 + (p[1] - a[2]) ** 2)
            if kind == 'power': return await s.ask(f'lm_power {a[0]} {x} {y} {a[3]}')
            now = s.shown.get(('power', *a)); out = [{}, {}, {}]
            if not now or a[3] == 9: return ''
            for i, l in enumerate(json.loads(now[1]).get('lists') or []):
                names = [q[0] for q in sorted(l or [], key=lambda q: -q[1])[:len(COLORS)]]
                for n in range(0, len(names), 3): out[i] |= {q: [] for q in names[n:n + 3]}
                for n in range(0, len(names), 3):
                    for p in (1, 151):
                        got = json.loads(await s.ask(f"lm_flow {a[0]} {x} {y} {a[3]} {('input', 'output', 'storage')[i]} {p} {p + 149} 3 {' '.join(names[n:n + 3])}"))
                        for q, r in zip(names[n:n + 3], got): out[i][q] += r
            return json.dumps(out, separators=(',', ':'))
        return await s.ask(' '.join(map(str, ('lm_' + kind, *a))))
    async def panels(s):
        """Only what somebody has open is ever asked; several people looking at the same thing cost no more than one."""
        async def one(k):
            try:
                old = s.shown.get(k); RANK.set(1 if old else 0); text = await s.look(k)
                if text and k[0] not in ('graph', 'pgraph') or text: s.shown[k] = (time.time(), text)
                if text and (not old or old[1] != text):
                    for ws, c in list(s.clients.items()):
                        if k in c.get('w', ()): c['got'].add(k); await s.push(ws, f'{{"type":"win","k":{json.dumps(k)},"d":{text}}}')
            except asyncio.CancelledError: raise
            except Gone: await asyncio.sleep(2)
            except Exception as e: print('Window', k[0], repr(e)[:200], flush=True); s.shown.pop(k, None); await asyncio.sleep(2)
        busy = {}
        while True:
            now, want = time.time(), {k for c in s.clients.values() for k in c.get('w', ()) if s.ok(NEEDS[k[0]]) or k[0] == 'log' and s.ok('chat')}
            for k in [k for k in s.shown if k not in want and now - s.shown[k][0] > 60]: s.shown.pop(k)
            for k in want:
                for ws, c in list(s.clients.items()):      # somebody else already has this open
                    if k in c.get('w', ()) and k not in c['got'] and k in s.shown: c['got'].add(k); await s.push(ws, f'{{"type":"win","k":{json.dumps(k)},"d":{s.shown[k][1]}}}')
                if k not in busy and now - s.shown.get(k, (0,))[0] > (WINDOWS[k[0]][1] if k[0] != 'log' else 1e9): busy[k] = asyncio.create_task(one(k)); busy[k].add_done_callback(lambda _, k=k: busy.pop(k, None))
            await asyncio.sleep(.15)
    async def alt(s): await s.squares('alt', 'a', s.alts, 8, 'alt')
    async def insides(s): await s.squares('look', 'l', s.looks, 6)
    async def wires(s): await s.squares('wires', 'c', s.circ, 25, 'circuit')
    async def labels(s):
        last = None
        while True:
            if s.clients:
                try:
                    raw = await s.ask('lm_labels'); d = json.loads(raw)
                    if not s.ok('tags'): d['tags'] = []; raw += '-'
                    if raw != last or s.fresh: last, s.fresh = raw, False; await s.send({**d, 'type': 'labels'})
                except asyncio.CancelledError: raise
                except Exception: pass
            await asyncio.sleep(2)
    def factorio(s):
        # the game's own process; with several servers on one machine, the one with our RCON port
        if s.proc and s.proc.is_running(): return s.proc
        found = [p for p in psutil.process_iter(['name', 'cmdline']) if (p.info['name'] or '').lower() in ('factorio', 'factorio.exe') and '--start-server' in ' '.join(p.info['cmdline'] or [])]
        found.sort(key=lambda p: str(CFG['rcon_port']) not in ' '.join(p.info['cmdline'])); s.proc = found[0] if found else None
        if s.proc: s.proc.cpu_percent()
        return s.proc
    async def stats(s):
        RANK.set(0); game = ask = None      # one short question every 3 seconds, so it need not wait
        while True:
            if s.clients:
                d = {'type': 'stats'}
                if not s.ok('stats'): await asyncio.sleep(3); continue
                ask = ask or asyncio.create_task(s.ask('lm_stats')); await asyncio.wait({ask}, timeout=1)      # while the game lags this has to wait, but the speed is shown
                if ask.done():
                    try: game = json.loads(ask.result())
                    except Exception: game = None
                    ask = None
                if game: d['game'] = game
                try:
                    p = s.factorio()
                    if p: d['host'] = {'cpu': round(p.cpu_percent()), 'mem': p.memory_info().rss}
                except psutil.Error: s.proc = None
                # what the map takes: of the game's time over the last 30 seconds, and of the machine
                s.spent.append((time.time(), sum(q[1] for q in s.cost.values())))
                if not s.playing:      # nobody to disturb, so the limit is off and the share says nothing
                    while len(s.spent) > 1: s.spent.popleft()
                while len(s.spent) > 2 and s.spent[-1][0] - s.spent[1][0] > 30: s.spent.popleft()
                (t0, a), (t1, b) = s.spent[0], s.spent[-1]
                d['map'] = {'cpu': round(s.me.cpu_percent()), 'mem': s.me.memory_info().rss, 'share': round((b - a) / 10 / (t1 - t0), 3) if t1 - t0 > 5 else None}
                if s.online: d['ups'] = 'paused' if s.frozen or s.hold and s.ups is None else s.ups and round(min(s.ups, 999), 1)
                await s.send(d)
            await asyncio.sleep(3)
    async def moving(s):
        while True:
            for ws, c in list(s.clients.items()):
                what = ''.join(k for k in 'ergt' if k in c.get('f', '') and s.ok({'e': 'enemies', 'r': 'robots'}.get(k, 'on'))).replace('t', 'a')
                if not c.get('v') or not s.online or not what: continue
                x0, y0, x1, y1 = c['v']; x1, y1 = min(x1, x0 + 11), min(y1, y0 + 11)      # never more than the closest views need
                try:
                    d = {'m': [], 'g': [], 'a': [], 'k': []}      # a few chunks at a time, so no single question is ever noticed in the game
                    for y in range(y0, y1 + 1, 4):
                        for x in range(x0, x1 + 1, 3):
                            q = json.loads(await s.ask(f"lm_live {c['s']} {x} {y} {min(x + 2, x1)} {min(y + 3, y1)} {what}"))
                            for k in d: d[k] += q.get(k) or []
                    await s.push(ws, json.dumps({**d, 'type': 'live', 's': c['s']}))
                except asyncio.CancelledError: raise
                except Exception: pass
            await asyncio.sleep(.35)
    def next_chunks(s, n):
        def score(k):
            near = min((abs(k[1] - c['x']) + abs(k[2] - c['y']) for c in s.clients.values() if c['s'] == k[0]), default=9999)
            return (s.todo[k] and k in s.chunks, near)      # just changed or never read before a re-check, then nearest first
        return heapq.nsmallest(n, s.todo, key=score)
    async def crawl(s):
        """Reads everything discovered, whether or not anybody looks. While people play only new and changed parts are read,
        in small pieces. Checking again what is already known waits until nobody is playing."""
        while True:
            if not s.todo or not s.online: s.wake.clear(); await s.wake.wait() if not s.todo else await asyncio.sleep(.5); continue
            ks = s.next_chunks(1 if s.playing else 1 if any(c.get('f') for c in s.clients.values()) else 8)
            if s.playing and s.todo[ks[0]] and ks[0] in s.chunks: await asyncio.sleep(1); continue
            only = {k for k in ks if k in s.only}
            for k in ks: s.todo.pop(k); s.only.discard(k)
            try:
                if s.playing: got = [await s.pieces(ks[0], range(8, 24) if ks[0] in only else range(40))]
                else: got = (await s.ask('lm_many ' + ';'.join('%d %d %d' % k for k in ks), later=True)).split('\n')[1:]
                for k, raw in zip(ks, got):
                    if not raw or raw.startswith('{"error"'): continue
                    gz = gzip.compress(raw.encode(), 5, mtime=0)
                    if k not in s.chunks or s.chunks[k][0] != gz:
                        s.digest(k, gz); s.db.execute('insert or replace into c values(?,?)', (':'.join(map(str, (s.seed, *k))), gz))
                        await s.send({'type': 'chunk', 'c': [k[1], k[2], s.chunks[k][3]]}, k[0])
                s.db.commit(); await asyncio.sleep(.005)
            except asyncio.CancelledError: raise
            except Exception as e:
                print('Reading the map:', repr(e)[:200])
                for k in ks: s.todo.setdefault(k, 1 if k in s.chunks else 0)
                await asyncio.sleep(2)
    async def pieces(s, k, which):
        """One chunk put together from small reads; parts that were not asked for stay as they were."""
        out, ids = {'x': k[1], 'y': k[2], 'n': [], 't': [], 'e': [], 'd': [], 'w': [], 'c': []}, {}
        def add(d, what):
            n = d['n'] or []; at = lambda i: ids.setdefault(n[i], len(ids)); base = len(out['c'])
            if 't' in what: out['t'] += [v if i % 2 else at(v) for i, v in enumerate(d['t'] or [])]
            if 'd' in what: out['d'] += [v if i % 4 else at(v) for i, v in enumerate(d['d'] or [])]
            if 'e' in what:
                out['e'] += [[at(e[0]), *e[1:6], e[6] - base if e[6] < 0 else e[6]] for e in d['e'] or []]
                out['w'] += [at(v) if i % 8 in (2, 6) else v for i, v in enumerate(d['w'] or [])]; out['c'] += d['c'] or []
        old = json.loads(gzip.decompress(s.chunks[k][0])) if 0 not in which else None
        if old: add(old, 't')
        for p in which:
            d = json.loads(await s.ask('lm_part %d %d %d %d' % (*k, p), later=True))
            if 'error' in d or d.get('hidden'): return ''
            add(d, 'ted')
        if old: add(old, 'd')      # plants under a new building are hidden by it; they are read again when nobody plays
        out['n'] = list(ids); return json.dumps(out, separators=(',', ':'))

PACKS = web.AppKey('packs', asyncio.Semaphore)
W = web.AppKey('w', World)
async def ws(rq):
    w = rq.app[W]; s = web.WebSocketResponse(heartbeat=20, compress=True, max_msg_size=2048)
    if len(w.clients) >= MAX_VIEWERS: raise web.HTTPServiceUnavailable(text='Too many viewers')
    await s.prepare(rq)
    await s.send_json({'type': 'extras', 'v': EXTRAS, 'may': w.may}); await s.send_json({'type': 'surfaces', 'surfaces': w.surfaces}); await s.send_json({'type': 'online', 'v': w.online})
    w.clients[s] = {'s': 1, 'x': 0, 'y': 0, 'busy': set()}; w.fresh = True
    try:
        async for m in s:
            if m.type != WSMsgType.TEXT: continue
            try:
                d = json.loads(m.data); v = d.get('v'); c = {'s': int(d['s']), 'x': int(d['x']), 'y': int(d['y']), 'v': [int(q) for q in v] if v else None, 'f': ''.join(k for k in 'alcergt' if k in str(d.get('f', ''))[:9] and (EXTRAS or k in 'erg')), 'w': windows(d.get('w')) if EXTRAS else [], 'got': set()}
                if v and len(v) != 4 or any(abs(q) > 40000 for q in (c['s'], c['x'], c['y'], *(c['v'] or ()))): raise ValueError
            except (ValueError, TypeError, KeyError, AttributeError, OverflowError, RecursionError): break
            if s not in w.clients: break
            if c['s'] != w.clients[s]['s'] or d.get('list'): w.told = {t for t in w.told if t[1] is not s}
            c['got'] = w.clients[s].get('got', set()) & set(c['w']); c['busy'] = w.clients[s]['busy']; w.clients[s] = c
            if d.get('list'): await s.send_json({'type': 'index', 's': int(d['s']), 'c': [[k[1], k[2], c[3]] for k, c in w.chunks.items() if k[0] == int(d['s'])]})
    finally: w.clients.pop(s, None); w.told = {t for t in w.told if t[1] is not s}
    return s
async def chunk(rq):
    c = rq.app[W].chunks.get(tuple(int(rq.match_info[k]) for k in 'sxy'))
    if not c: raise web.HTTPNotFound()
    return web.Response(body=c[0], headers={'Content-Encoding': 'gzip', 'Content-Type': 'application/json', 'Cache-Control': 'max-age=86400'})
def bundle(c, s, rx, ry):
    out = []
    for y in range(ry * REG - 1, ry * REG + REG + 1):
        for x in range(rx * REG - 1, rx * REG + REG + 1):
            q = c.get((s, x, y))
            if q: out.append(b'%d %d %d ' % (x, y, q[3]) + gzip.decompress(q[0]).strip())
    return gzip.compress(b'\n'.join(out), 1)
async def area(rq):      # 16 x 16 chunks and the ones around them, one per line
    async with rq.app[PACKS]: b = await asyncio.to_thread(bundle, rq.app[W].chunks, *[int(rq.match_info[k]) for k in 'sxy'])      # two at a time, however many ask
    return web.Response(body=b, headers={'Content-Encoding': 'gzip', 'Content-Type': 'text/plain', 'Cache-Control': 'no-store'})
async def find(rq):
    w = rq.app[W]
    if not EXTRAS or not w.ok('search'): raise web.HTTPNotFound()
    return web.json_response(w.find(int(rq.match_info['s']), rq.match_info['n']), headers={'Cache-Control': 'no-store'})
async def region(rq):
    b = rq.app[W].region(*[int(rq.match_info[k]) for k in 'sxy'])
    if not b: raise web.HTTPNotFound()
    return web.Response(body=b, content_type='image/png', headers={'Cache-Control': 'max-age=86400'})
STAMPS = {}
def stamp(folder):      # made from the files themselves, so a changed file always gets a new address
    now = sorted((f, os.stat(f).st_mtime_ns, os.stat(f).st_size) for f in glob.glob(f'{ROOT}/{folder}/*') if os.path.isfile(f))
    if STAMPS.get(folder, (None,))[0] != now:
        q = hashlib.sha256()
        for f, *_ in now: q.update(os.path.basename(f).encode()); q.update(open(f, 'rb').read())
        STAMPS[folder] = now, q.hexdigest()[:14]
    return STAMPS[folder][1]
async def index(rq):     # the addresses change with the files, because some proxies keep them for hours whatever they are told
    page = open(ROOT + '/web/index.html', encoding='utf8').read().replace('{web}', await asyncio.to_thread(stamp, 'web')).replace('{sprites}', await asyncio.to_thread(stamp, 'cache/sprites'))
    return web.Response(text=page, content_type='text/html', headers={'Cache-Control': 'no-cache'})
async def sprite(rq):
    f = f"{ROOT}/cache/sprites/{rq.match_info['f']}"
    if not os.path.isfile(f): raise web.HTTPNotFound()
    return web.FileResponse(f)
async def life(app):
    w = app[W]; ts = [asyncio.create_task(f()) for f in (w.poll, w.positions, w.alt, w.insides, w.wires, w.sweep, w.crawl, w.labels, w.moving, w.stats, w.panels, w.keep)]; yield
    for t in ts: t.cancel()
    await asyncio.gather(*ts, return_exceptions=True)
@web.middleware
async def fresh(rq, handler):
    try: r = await handler(rq)
    except web.HTTPException as e: e.headers['Cache-Control'] = 'no-store'; raise      # or Cloudflare keeps "not found" for hours, and so does the browser
    if rq.path.startswith(('/web/', '/sprites/')): r.headers['Cache-Control'] = 'max-age=604800' if rq.path[1] == 's' and r.status in (200, 206) else 'no-cache'
    return r
async def make():
    app = web.Application(middlewares=[fresh]); app[W] = World(); app[PACKS] = asyncio.Semaphore(2); app.cleanup_ctx.append(life)
    app.add_routes([web.get('/', index), web.get('/ws', ws), web.get(r'/chunk/{s:\d+}/{x:-?\d+}/{y:-?\d+}', chunk), web.get(r'/area/{s:\d+}/{x:-?\d+}/{y:-?\d+}', area), web.get(r'/region/{s:\d+}/{x:-?\d+}/{y:-?\d+}', region),
                    web.get(r'/find/{s:\d+}/{n:[\w. -]{1,100}}', find), web.static('/web', ROOT + '/web'), web.get(r'/sprites/{v:[0-9a-f]+}/{f:[a-z0-9]+\.(?:webp|json|ttf)}', sprite)])
    return app
if __name__ == '__main__': web.run_app(make(), host=CFG['web_host'], port=CFG['web_port'])

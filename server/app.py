"""Live map server: asks Factorio what changed over RCON and pushes it to browsers.  Run: python server/app.py"""
import asyncio, heapq, gzip, io, json, os, sqlite3, sys, time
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
REG = 16   # chunks per overview picture side

class World:
    def __init__(s):
        s.sp = json.load(open(ROOT + '/cache/sprites/sprites.json'))
        s.rcon = Rcon(CFG['rcon_host'], CFG['rcon_port'], CFG['rcon_password'])
        s.live = Rcon(CFG['rcon_host'], CFG['rcon_port'], CFG['rcon_password'])     # its own line, so players never wait for map parts
        s.surfaces, s.chunks, s.todo, s.clients, s.regions, s.online, s.busy = [], {}, {}, {}, {}, False, 0.0
        s.wake = asyncio.Event()
        s.db = sqlite3.connect(ROOT + '/cache/world.sqlite'); s.db.execute('create table if not exists c(k text primary key, gz blob)')
        s.seed, s.fresh, s.proc = None, True, None
    async def send(s, msg, surface=None):
        text = json.dumps(msg, separators=(',', ':'))
        for ws, c in list(s.clients.items()):
            if surface in (None, c['s']):
                try: await asyncio.wait_for(ws.send_str(text), 5)
                except Exception: s.clients.pop(ws, None)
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
        old = s.chunks.get(key)
        s.chunks[key] = (gz, ground.reshape(32, 32, 3) if len(ground) == 1024 else None, boxes, (old[3] + 1) if old else int(time.time()))
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1): s.regions.pop((key[0], (key[1] + dx) // REG, (key[2] + dy) // REG), None)
    def region(s, sf, rx, ry):
        k = (sf, rx, ry)
        if k in s.regions: return s.regions[k]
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
        sf = json.loads(await s.rcon.call('lm_surfaces')); seed = next((q['seed'] for q in sf if q['i'] == 1), 0)
        if seed != s.seed:
            s.seed, s.chunks, s.regions, s.todo, s.surfaces = seed, {}, {}, {}, []
            for k, gz in s.db.execute('select k, gz from c where k like ?', (f'{seed}:%',)): s.digest(tuple(map(int, k.split(':')[1:])), gz)
        sf = [{k: v for k, v in q.items() if k != 'seed'} for q in sf]
        if sf != s.surfaces:
            new = {q['i'] for q in sf} - {q['i'] for q in s.surfaces}; s.surfaces = sf
            for i in new:
                for c in filter(None, (await s.rcon.call(f'lm_chunks {i}')).split(';')): s.todo[(i, *map(int, c.split(',')))] = 1
            s.wake.set(); await s.send({'type': 'surfaces', 'surfaces': sf})
    async def poll(s):
        last = 0
        while True:
            try:
                if time.time() - last > 5: await s.refresh_surfaces(); last = time.time()
                d = await s.rcon.call('lm_dirty')
                if d:
                    for k in d.split(';'): s.todo[tuple(map(int, k.split(':')))] = 0     # 0 = just changed, goes first
                    s.wake.set()
                if not s.online: s.online = True; await s.send({'type': 'online', 'v': True})
            except asyncio.CancelledError: raise
            except Exception as e:
                if s.online or not last: print('Factorio server not reachable:', repr(e)); last = last or 1
                if s.online: s.online = False; await s.send({'type': 'online', 'v': False})
                await asyncio.sleep(3)
            await asyncio.sleep(1)
    async def positions(s):
        while True:
            if s.clients and s.online:
                try: st = json.loads(await s.live.call('lm_state')); st['type'] = 'state'; await s.send(st)
                except asyncio.CancelledError: raise
                except Exception: await asyncio.sleep(1)
            await asyncio.sleep(.2)
    async def labels(s):
        last = None
        while True:
            if s.clients and s.online:
                try:
                    raw = await s.rcon.call('lm_labels')
                    if raw != last or s.fresh: last, s.fresh = raw, False; await s.send({**json.loads(raw), 'type': 'labels'})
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
        while True:
            if s.clients:
                d = {'type': 'stats'}
                if s.online:
                    try:
                        d['game'] = json.loads(await s.rcon.call('lm_stats'))
                    except asyncio.CancelledError: raise
                    except Exception: d.pop('game', None)
                try:
                    p = s.factorio()
                    if p: d['host'] = {'cpu': round(p.cpu_percent()), 'mem': p.memory_info().rss}
                except psutil.Error: s.proc = None
                await s.send(d)
            await asyncio.sleep(3)
    async def moving(s):
        while True:
            took = 0
            for ws, c in list(s.clients.items()):
                if not c.get('v') or not s.online: continue
                x0, y0, x1, y1 = c['v']; x1, y1 = min(x1, x0 + 11), min(y1, y0 + 11)      # never more than the closest views need
                try:
                    t = time.time(); d = json.loads(await s.live.call(f"lm_live {c['s']} {x0} {y0} {x1} {y1}")); took += time.time() - t
                    if 'error' not in d: await asyncio.wait_for(ws.send_json({**d, 'type': 'live', 's': c['s']}), 5)
                except asyncio.CancelledError: raise
                except Exception: pass
            await asyncio.sleep(max(.35, took * 5))
    def next_chunks(s, n):
        def score(k):
            near = min((abs(k[1] - c['x']) + abs(k[2] - c['y']) for c in s.clients.values() if c['s'] == k[0]), default=9999)
            return (s.todo[k] and k in s.chunks, near)      # just changed or never read before a re-check, then nearest first
        return heapq.nsmallest(n, s.todo, key=score)
    async def crawl(s):
        """Reads everything discovered, whether or not anybody looks. A chunk costs the game about 5 ms."""
        playing = 1
        while True:
            if not s.todo: s.wake.clear(); await s.wake.wait()
            ks = s.next_chunks(2 if playing else 8); new = any(k not in s.chunks or s.todo[k] == 0 for k in ks)
            for k in ks: s.todo.pop(k)
            try:
                head, *raws = (await s.rcon.call('lm_many ' + ';'.join('%d %d %d' % k for k in ks))).split('\n'); playing = int(head)
                for k, raw in zip(ks, raws):
                    if not raw or raw.startswith('{"error"'): continue
                    gz = gzip.compress(raw.encode(), 5, mtime=0)
                    if k not in s.chunks or s.chunks[k][0] != gz:
                        s.digest(k, gz); s.db.execute('insert or replace into c values(?,?)', (':'.join(map(str, (s.seed, *k))), gz))
                        await s.send({'type': 'chunk', 'c': [k[1], k[2], s.chunks[k][3]]}, k[0])
                s.db.commit(); await asyncio.sleep((.05 if new else .25) if playing else .005)      # leaves the game most of its time
            except asyncio.CancelledError: raise
            except Exception:
                for k in ks: s.todo.setdefault(k, 1)
                await asyncio.sleep(2)

W = web.AppKey('w', World)
async def ws(rq):
    w = rq.app[W]; s = web.WebSocketResponse(heartbeat=20, compress=True); await s.prepare(rq)
    await s.send_json({'type': 'surfaces', 'surfaces': w.surfaces}); await s.send_json({'type': 'online', 'v': w.online})
    w.clients[s] = {'s': 1, 'x': 0, 'y': 0}; w.fresh = True
    try:
        async for m in s:
            if m.type != WSMsgType.TEXT: continue
            d = json.loads(m.data); w.clients[s] = {'s': int(d['s']), 'x': int(d['x']), 'y': int(d['y']), 'v': [int(q) for q in d['v'][:4]] if d.get('v') else None}
            if d.get('list'): await s.send_json({'type': 'index', 's': int(d['s']), 'c': [[k[1], k[2], c[3]] for k, c in w.chunks.items() if k[0] == int(d['s'])]})
    finally: w.clients.pop(s, None)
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
    b = await asyncio.to_thread(bundle, rq.app[W].chunks, *[int(rq.match_info[k]) for k in 'sxy'])
    return web.Response(body=b, headers={'Content-Encoding': 'gzip', 'Content-Type': 'text/plain', 'Cache-Control': 'no-store'})
async def region(rq): return web.Response(body=rq.app[W].region(*[int(rq.match_info[k]) for k in 'sxy']), content_type='image/png', headers={'Cache-Control': 'max-age=86400'})
async def index(rq): return web.FileResponse(ROOT + '/web/index.html', headers={'Cache-Control': 'no-cache'})
async def life(app):
    w = app[W]; ts = [asyncio.create_task(f()) for f in (w.poll, w.positions, w.crawl, w.labels, w.moving, w.stats)]; yield
    for t in ts: t.cancel()
@web.middleware
async def fresh(rq, handler):
    r = await handler(rq)
    if rq.path.startswith(('/web/', '/sprites/')): r.headers['Cache-Control'] = 'no-cache'
    return r
async def make():
    app = web.Application(middlewares=[fresh]); app[W] = World(); app.cleanup_ctx.append(life)
    app.add_routes([web.get('/', index), web.get('/ws', ws), web.get(r'/chunk/{s:\d+}/{x:-?\d+}/{y:-?\d+}', chunk), web.get(r'/area/{s:\d+}/{x:-?\d+}/{y:-?\d+}', area), web.get(r'/region/{s:\d+}/{x:-?\d+}/{y:-?\d+}', region),
                    web.static('/web', ROOT + '/web'), web.static('/sprites', ROOT + '/cache/sprites')])
    return app
if __name__ == '__main__': web.run_app(make(), host=CFG['web_host'], port=CFG['web_port'])

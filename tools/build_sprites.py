"""Builds the sprite cache from YOUR installed game and mods. The output stays in cache/ (git-ignored, never share it).
Usage: python tools/build_sprites.py --game S:/Factorio --mods path/to/mods --dump path/to/data-raw-dump.json"""
import argparse, functools, glob, io, json, math, os, re, sys, time, zipfile
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from PIL import Image, ImageChops
PPT, PAGE, PAD = 64, 2048, 8
DN = ['north', 'east', 'south', 'west']
ORANGE = (222, 128, 33)
GAME = MODS = None

def setup(game, mods):
    global GAME, MODS
    GAME, MODS = game, {}
    for z in glob.glob(os.path.join(mods, '*.zip')):
        MODS[os.path.basename(z)[:-4].rpartition('_')[0]] = z
@functools.lru_cache(8)
def modzip(path):
    z = zipfile.ZipFile(path); return z, z.namelist()[0].split('/')[0]
@functools.lru_cache(40)
def load(path):
    mod, _, rest = path[2:].partition('__/')
    p = os.path.join(GAME, 'data', mod, rest)
    try:
        if os.path.exists(p): return Image.open(p).convert('RGBA')
        z, root = modzip(MODS[mod]); return Image.open(io.BytesIO(z.read(f'{root}/{rest}'))).convert('RGBA')
    except Exception: return None

def find(o, path):
    for k in path.split('.'):
        if isinstance(o, list): o = o[int(k)] if k.isdigit() and int(k) < len(o) else None
        elif isinstance(o, dict): o = o.get(k)
        else: return None
    return o
def num(v, d=0): return v if isinstance(v, (int, float)) else d
def xy(v):
    if isinstance(v, dict): return num(v.get('x')), num(v.get('y'))
    return (num(v[0]), num(v[1])) if isinstance(v, list) and len(v) > 1 else (0, 0)
def grouped(a): return bool(a) and all(isinstance(g, dict) and 'render_layer' in g for g in a)

def layers(n, d=0, frame=None, turn=None, sheet=False):
    """Flattens any graphics definition into single pictures. d: 0-3, frame: fixed frame, turn: 0..1 for rotated sprites."""
    if isinstance(n, list):
        if grouped(n): return [l for g in n for l in layers(g, d, frame, turn, sheet)]
        return layers(n[0], d, frame, turn, sheet) if n else []
    if not isinstance(n, dict): return []
    if 'layers' in n: return [l for g in n['layers'] for l in layers(g, d, frame, turn, sheet)]
    if any(k in n for k in DN): return layers(n.get(DN[d]) or n.get('north'), d, frame, turn)
    if 'sheet' in n: return layers(n['sheet'], d, d if frame is None else frame, turn, True)
    if 'sheets' in n: return [l for g in n['sheets'] for l in layers(g, d, d if frame is None else frame, turn, True)]
    files = [n['filename']] if 'filename' in n else n.get('filenames')
    st = n.get('stripes') if not files else None
    if st: files = [q['filename'] for q in st]
    if not files:
        for k in ('structure', 'picture', 'animation', 'sprite'):
            if n.get(k): return layers(n[k], d, frame, turn, sheet)
        return []
    if n.get('draw_as_light') or n.get('draw_as_glow') and n.get('blend_mode') or n.get('blend_mode') in ('additive', 'additive-soft'): return []
    s = n.get('size')
    w, h = (s if isinstance(s, list) else (s, s)) if s else (n.get('width', 0), n.get('height', 0))
    if not w or not h: return []
    x, y = xy(n.get('position')); x, y = num(n.get('x'), x), num(n.get('y'), y)
    fc, dc = int(num(n.get('frame_count'), 1)), int(num(n.get('direction_count'), 1))
    i = frame
    if turn is not None and dc > 1: i = round(turn * dc * (2 if n.get('back_equals_front') else 1)) % dc * fc + (frame or 0) % fc
    elif i is None: i = d * dc // 4 * fc if dc >= 4 else 0
    elif dc == 1 and fc == 1 and not sheet and not n.get('variation_count'): i = 0
    total = fc * dc if fc * dc > 1 else int(num(n.get('variation_count'), 1))
    line = int(num(n.get('line_length'))) or (int(num(n.get('frames'), 4)) if sheet else fc if dc > 1 and fc > 1 else total)
    line = max(line, 1); row = i // line
    if st and len(st) > 1 and all(num(q.get('width_in_frames'), 1) == num(st[0].get('width_in_frames'), 1) for q in st):      # sheets below each other
        line = int(num(st[0].get('width_in_frames'), 1)) or 1; row = i // line
        for q in st:
            f = q['filename']; tall = int(num(q.get('height_in_frames'), 1))
            if row < tall: break
            row -= tall
    elif st: f = files[0]
    elif len(files) > 1:
        per = int(num(n.get('lines_per_file'), 1)) or 1
        f = files[min(row // per, len(files) - 1)]; row %= per
    else: f = files[0]
    t = n.get('tint')
    if t:
        c = [num(t.get(k), 0 if k != 'a' else 1) for k in 'rgba'] if isinstance(t, dict) else (list(t) + [1])[:4]
        if max(c) > 1: c = [v / 255 for v in c]
        t = c
    sx, sy = xy(n.get('shift'))
    return [dict(f=f, x=int(x + i % line * w), y=int(y + row * h), w=int(w), h=int(h), k=num(n.get('scale'), 1), sx=sx, sy=sy, t=t,
                 sh=bool(n.get('draw_as_shadow')), m=bool(n.get('apply_runtime_tint')))]

def compose(ls, ppt=PPT, mask=None):
    """Draws layers into one trimmed picture. Returns (left, top, image) in tiles, or None."""
    got = []
    for l in ls:
        im = load(l['f'])
        if im is None or l['x'] + l['w'] > im.width or l['y'] + l['h'] > im.height: continue
        im = im.crop((l['x'], l['y'], l['x'] + l['w'], l['y'] + l['h']))
        bb = im.getbbox()
        if not bb: continue
        k = l['k'] * ppt / 32
        W, H = max(1, round(l['w'] * k)), max(1, round(l['h'] * k * l.get('st', 1)))
        if (W, H) != im.size: im = im.resize((W, H), Image.LANCZOS if W < im.width else Image.BICUBIC)
        t = l['t'] or (1, 1, 1, 1)
        if l['m'] and mask is None: t = [c / 255 for c in ORANGE] + [1]
        if tuple(t) != (1, 1, 1, 1):
            im = Image.merge('RGBA', [b.point(lambda v, c=c: int(v * min(c, 1))) for b, c in zip(im.split(), t)])
        if l.get('a'): im = im.rotate(-l['a'], Image.BICUBIC, expand=True)
        got.append((l['sx'] * ppt - im.width / 2, l['sy'] * ppt - im.height / 2, im))
    if not got: return None
    x0, y0 = math.floor(min(g[0] for g in got)), math.floor(min(g[1] for g in got))
    x1, y1 = math.ceil(max(g[0] + g[2].width for g in got)), math.ceil(max(g[1] + g[2].height for g in got))
    out = Image.new('RGBA', (x1 - x0, y1 - y0))
    for x, y, im in got: out.alpha_composite(im, (round(x - x0), round(y - y0)))
    bb = out.getbbox()
    if not bb: return None
    out = out.crop(bb)
    lim = PAGE - 2 * PAD
    f = min(1, lim / max(out.size)); w, h = out.size
    if f < 1: out = out.resize((max(1, int(w * f)), max(1, int(h * f))), Image.LANCZOS)
    return (x0 + bb[0]) / ppt, (y0 + bb[1]) / ppt, w / ppt, h / ppt, out.size, out.tobytes()

PIPES = ['straight_vertical_single', 'ending_up', 'ending_right', 'corner_up_right', 'ending_down', 'straight_vertical', 'corner_down_right', 't_right',
         'ending_left', 'corner_up_left', 'straight_horizontal', 't_up', 'corner_down_left', 't_left', 't_down', 'cross']
HEAT = [{'straight_vertical_single': 'single', 'corner_up_right': 'corner_right_up', 'corner_down_right': 'corner_right_down',
         'corner_up_left': 'corner_left_up', 'corner_down_left': 'corner_left_down'}.get(s, s) for s in PIPES]
WALLS = {0: 'single', 2: 'ending_right', 4: 'straight_vertical', 6: 'corner_right_down', 8: 'ending_left', 10: 'straight_horizontal', 12: 'corner_left_down', 14: 't_up'}
R8 = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
ROWS = [2, 0, 3, 1]
MAIN = ['graphics_set.animation', 'graphics_set.animations', 'graphics_set.north_graphics_set.animation', 'robot_door.animation', 'graphics_set.idle_animation', 'graphics_set.structure', 'graphics_set.picture', 'chargable_graphics.picture', 'structure', 'pictures', 'picture',
        'picture_off', 'off_animation', 'animations', 'animation', 'sprites', 'sprite', 'base', 'picture_safe', 'power_on_animation', 'graphics_set.base_picture', 'idle', 'run_animation']
UNDER = ['integration_patch', 'graphics_set.integration_patch', 'lower_layer_picture', 'base_picture', 'integration']
ROLL = {'locomotive', 'cargo-wagon', 'fluid-wagon', 'artillery-wagon', 'infinity-cargo-wagon'}
SKIP = {'corpse', 'rail-remnants', 'cargo-pod', 'item-entity', 'capture-robot', 'armor', 'item-request-proxy',
        'deconstructible-tile-proxy', 'tile-ghost', 'rocket-silo-rocket', 'rocket-silo-rocket-shadow', 'temporary-container', 'fish-corpse', 'spider-leg'}
NV = 8

def half(ls, side):
    """Only the half of each picture on that side (0 north, 1 east, 2 south, 3 west), and a little over the middle."""
    out = []
    for l in ls:
        l, a = dict(l), 'xy'[side % 2 == 0]; size = 'wh'[side % 2 == 0]; keep = round(l[size] * .58); cut = l[size] - keep
        if side in (1, 2): l[a] += cut
        l['s' + a] += (cut if side in (1, 2) else -cut) / 2 * l['k'] / 32; l[size] = keep; out.append(l)
    return out

def variants(t, p):
    """key -> list of layers. Keys are what web/map.js looks up."""
    v = {}
    belt = find(p, 'belt_animation_set.animation_set')
    def row(r, f=0): return layers(belt, frame=r * int(num(belt.get('frame_count'), 1)) + f) if belt else []
    if t == 'transport-belt':
        for r in range(12):
            for f in range(int(num(belt.get('frame_count'), 1))): v[f'{r}.{f}'] = row(r, f)
    elif t in ('underground-belt', 'loader', 'loader-1x1', 'linked-belt'):
        for d in range(4):
            # exits are stored facing backwards; under a hood the belt shows on the open half only
            for k, side, name, turn in ((0, d + 2, 'in', 0), (1, d, 'out', 2)):
                under = row(ROWS[d]); under = half(under, side % 4) if t == 'underground-belt' else under
                v[f'{k}.{d}'] = under + layers(find(p, 'structure.direction_' + name), (d + turn) % 4)
    elif t in ('pipe', 'infinity-pipe'):
        for m in range(16): v[str(m)] = layers(find(p, 'pictures.' + PIPES[m]))
        for m, k in ((5, 'vertical'), (10, 'horizontal')): v[f'w{m}'] = [l for l in layers(find(p, f'pictures.straight_{k}_window')) if not l['sh']]; v[f'g{m}'] = layers(find(p, f'pictures.{k}_window_background'))
        v['fl'] = layers(find(p, 'pictures.low_temperature_flow'))
    elif t == 'heat-pipe':
        for m in range(16): v[str(m)] = layers(find(p, 'connection_sprites.' + HEAT[m]))
    elif t == 'wall':
        for m, s in WALLS.items(): v[str(m)] = layers(find(p, 'pictures.' + s), frame=0)
    elif t == 'gate':
        for d in range(4): v[str(d)] = layers(p.get('horizontal_animation' if d % 2 else 'vertical_animation'), frame=0)
    elif 'rail' in t and t not in ('rail-signal', 'rail-chain-signal', 'rail-support', 'rail-ramp'):
        for i, n in enumerate(R8):
            q = find(p, 'pictures.' + n)
            if not q: continue
            for part, ks in (('a', ['stone_path_background', 'stone_path']), ('b', ['ties']), ('c', ['backplates', 'metals'])):
                v[f'{i * 2}{part}'] = [l for k in ks for l in layers(q.get(k), frame=0)]
    elif t == 'electric-pole':
        for i in range(4): v[str(i)] = layers(p.get('pictures'), turn=i / 4)
    elif t == 'train-stop':
        for d in range(4): v[str(d)] = layers(p.get('animations'), d) + layers(p.get('top_animations'), d)
    elif t == 'optimized-decorative':
        a = p.get('pictures'); a = a if isinstance(a, list) else [a]
        for i, q in enumerate(a[:NV]): v[str(i)] = layers(q, frame=0)
    elif t == 'rail-ramp':
        for d in range(4):
            q = find(p, 'pictures.' + DN[d])
            v[str(d)] = [l for k in ('stone_path_background', 'ties', 'stone_path', 'backplates', 'metals') for l in layers((q or {}).get(k), frame=0)]
    elif t == 'rail-support':
        for d in range(8): v[str(d)] = layers(find(p, 'graphics_set.structure'), turn=d / 16)
    elif t in ('rail-signal', 'rail-chain-signal'):
        s = find(p, 'ground_picture_set.structure')
        for d in range(16): v[str(d)] = layers(s, turn=d / 16)
    elif t == 'cliff':
        for o, q in (p.get('orientations') or {}).items():
            a = q.get('pictures')
            v[o] = layers(q.get('pictures_lower'), frame=0) + (layers(a[0]) if isinstance(a, list) and a else layers(a, frame=0))
    elif t == 'inserter':
        px, py = xy(p.get('pickup_position')); k = num(p.get('starting_distance'), .7) / max(math.hypot(px, py), .1); px, py = px * k, py * k      # where the hand waits
        for d in range(4):
            x, y = px, py
            for _ in range(d): x, y = -y, x
            # two parts of the same length with a raised elbow, waiting above the pickup spot; seen from the south, higher is further up
            y -= .08; part = num(p.get('hand_size'), .75); up = .6 * math.sqrt(max(0, part ** 2 - (math.hypot(x, y) / 2) ** 2)); ex, ey = x / 2, y / 2 - up; arm = []
            for pic, x0, y0, x1, y1, least in (('hand_base_picture', 0, 0, ex, ey, .2), ('hand_open_picture', ex, ey, x, y, .45)):
                a = math.atan2(x1 - x0, y0 - y1); ln = max(least, math.hypot(x1 - x0, y1 - y0))
                for l in layers(p.get(pic)): arm.append({**l, 'sx': x1 - math.sin(a) * ln / 2, 'sy': y1 + math.cos(a) * ln / 2, 'a': math.degrees(a), 'st': ln / max(l['h'] * l['k'] / 32, .01)})
            v[str(d)] = layers(p.get('platform_picture'), (d + 2) % 4); v[f'{d}t'] = arm
    elif t == 'resource':
        s = p.get('stages') or {}; q = s.get('sheet') or s
        b = (q.get('layers') or [q])[0]; st = int(num(b.get('frame_count'), 1)); vc = int(num(b.get('variation_count'), 1))
        for i in range(st):
            for j in range(min(vc, NV)): v[f'{i}.{j}'] = layers(q, frame=j * st + i)
    elif t in ('tree', 'plant') and p.get('variations'):
        for i, q in enumerate(p['variations'][:NV]):
            leaf = layers(q.get('leaves'), frame=0); c = (p.get('colors') or [None])[0]
            if c:       # leaves are coloured in the browser, each tree has its own shade
                for l in leaf: l['m'] = not l['sh']
            sh = layers(q.get('shadow'), frame=0)
            for l in sh: l['sh'] = True      # not marked as a shadow in every plant
            v[str(i)] = sh + layers(q.get('trunk'), frame=0) + leaf
    elif t in ('simple-entity', 'simple-entity-with-owner', 'simple-entity-with-force', 'tree', 'plant') and isinstance(p.get('pictures') or p.get('animations'), list) and not grouped(p.get('pictures') or p.get('animations')):
        for i, q in enumerate((p.get('pictures') or p['animations'])[:64]): v[str(i)] = layers(q)
    elif t == 'rocket-silo':
        v['0'] = [l for k in ('shadow_sprite', 'hole_sprite', 'door_back_sprite', 'door_front_sprite', 'base_day_sprite', 'base_front_sprite') for l in layers(p.get(k))]
    elif t == 'character':
        a = p['animations'][0]
        for d in range(8):
            for f in range(0, 22, 2): v[f'r{d}.{f // 2}'] = layers(a['running'], frame=f, turn=d / 8)
            v[f'i{d}'] = layers(a['idle'], frame=0, turn=d / 8)
    elif t in ROLL:
        for i in range(64): v[str(i)] = layers(find(p, 'pictures.rotated'), turn=i / 64)
    elif t == 'car':
        for i in range(32): v[str(i)] = layers(p.get('animation'), frame=0, turn=i / 32) + layers(p.get('turret_animation'), turn=i / 32)
    elif t == 'unit':
        for i in range(16):
            for f in range(4): v[f'{i}.{f}'] = layers(p.get('run_animation'), frame=f * 4, turn=i / 16)
    elif t in ('segment', 'segmented-unit', 'spider-unit'):      # demolishers piece by piece; stompers and strafers without their legs
        for i in range(16): v[f'{i}.0'] = [l for q in ([p.get('animation')] if t != 'spider-unit' else [find(p, 'graphics_set.shadow_animation'), find(p, 'graphics_set.base_animation'), find(p, 'graphics_set.animation')]) for l in layers(q, turn=i / 16)]
    elif t in ('asteroid', 'asteroid-chunk'):
        for i, q in enumerate((find(p, 'graphics_set.variations') or [])[:4]): v[str(i)] = layers(q.get('color_texture'))
    elif t == 'fish':
        q = p.get('pictures'); v = {str(i): layers(q) if isinstance(q, dict) else layers(q[i]) for i in range(1 if isinstance(q, dict) else len(q))}
    elif t == 'spider-vehicle': v['0'] = layers(find(p, 'graphics_set.base_animation')) + layers(find(p, 'graphics_set.animation'), turn=0)
    elif t in ('ammo-turret', 'electric-turret', 'fluid-turret', 'turret', 'artillery-turret'):
        b = find(p, 'graphics_set.base_visualisation'); b = [q.get('animation') for q in b] if isinstance(b, list) else [b.get('animation')] if b else [p.get('base_picture'), p.get('integration')]
        for d in range(4):
            head = [p.get('folded_animation')] if p.get('folded_animation') else [p.get('cannon_barrel_pictures'), p.get('cannon_base_pictures')]
            v[str(d)] = [l for q in b for l in layers(q, d)] + [l for q in head for l in layers(q, d, turn=d / 4)]
            v[f'b{d}'] = [l for q in b for l in layers(q, d)]; v[f'i{d}'] = [l for q in head for l in layers(q, d, turn=d / 4)]
        if t != 'turret':      # the gun while it aims, in 32 directions
            aim = [p.get('prepared_animation') or p.get('attacking_animation')] if p.get('folded_animation') else [p.get('cannon_barrel_pictures'), p.get('cannon_base_pictures')]
            for i in range(32): v[f'h{i}'] = [l for q in aim for l in layers(q, i // 8, turn=i / 32)]
    else:
        main = next((find(p, m) for m in MAIN if layers(find(p, m))), None)
        for d in range(4):
            ls = [l for u in UNDER if find(p, u) is not main for l in layers(find(p, u), d)]
            if t in ('splitter', 'lane-splitter'):
                for s in ((-.5, .5) if t == 'splitter' else (0,)):
                    ls += [{**l, 'sx': l['sx'] + (s if d % 2 == 0 else 0), 'sy': l['sy'] + (s if d % 2 else 0)} for l in row(ROWS[d])]
                ls += layers(p.get('structure_patch'), d)
            if t == 'fusion-generator': ls += layers(find(p, f'graphics_set.{DN[d]}_graphics_set.animation'))
            elif t == 'beacon': ls += [l for g in find(p, 'graphics_set.animation_list') or [] if g.get('always_draw') for l in layers(g.get('animation'))]
            elif t in ('cargo-landing-pad', 'space-platform-hub'): ls += layers(find(p, 'graphics_set.picture'), d) + layers(find(p, 'graphics_set.animation'), d) + [l for g in find(p, 'cargo_station_parameters.giga_hatch_definitions') or [] for k in ('hatch_graphics_back', 'hatch_graphics_front') for l in layers(g.get(k), d, frame=0)]      # the building, its dish, and the closed hatch
            else: ls += layers(main, d)
            for w in find(p, 'graphics_set.working_visualisations') or []:
                if isinstance(w, dict) and w.get('always_draw') and w.get('apply_tint') != 'status' and not w.get('draw_as_light'):
                    ls += layers(w.get(DN[d] + '_animation') or w.get('animation'), d)
            if t == 'fusion-reactor': ls += [l for g in find(p, 'graphics_set.connections_graphics') or [] for l in layers(g.get('pictures'), frame=0)]
            if t.endswith('combinator'):
                for k in p:
                    if k.endswith(('_symbol_sprites', 'stack_size_sprites', 'rocket_capacity_sprites')): v[f"y{k.replace('_symbol', '').replace('_sprites', '')}.{d}"] = layers(p[k], d)
            if t == 'storage-tank' and d == 0: v['g'] = layers(find(p, 'pictures.window_background'))
            if t == 'agricultural-tower' and d == 0:
                c = find(p, 'crane.parts') or []
                for q in c:
                    if q.get('name') == 'hub': v |= {f'c{i}': [l for l in layers(q.get('rotated_sprite'), turn=i / 32)] for i in range(32)}
                    if q.get('name') in ('arm_central', 'arm_outer'): v |= {f"{'m' if q['name'] == 'arm_central' else 'o'}{i}": layers(q.get('rotated_sprite'), turn=i / 16) for i in range(16)}
                    if q.get('name') == 'grappler-claw': v['cg'] = layers(q.get('sprite') or q.get('rotated_sprite'))
            if t == 'roboport': ls += layers(p.get('base_patch')) + layers(p.get('door_animation_up')) + layers(p.get('door_animation_down'))
            v[str(d)] = ls
        if find(p, 'platform_graphics_set.picture'): v['p'] = layers(find(p, 'platform_graphics_set.picture'))
    return v

def job(a):
    t, name, p = a; out, seen = {}, {}
    ppt = 16 if t.startswith('segment') else 32 if t in ROLL or t in ('car', 'unit', 'spider-unit') else PPT
    try:
        for k, ls in variants(t, p).items():
            sig = json.dumps(ls, sort_keys=True)
            if sig in seen: out[k] = seen[sig]; continue
            body = [l for l in ls if not l['sh']]; parts = {}
            if t not in ('unit', 'unit-spawner') and any(l['m'] for l in body):
                parts['m'] = compose([{**l, 't': None} for l in body if l['m']], ppt, True); body = [l for l in body if not l['m']]
            parts['b'] = compose(body, ppt); parts['s'] = compose([l for l in ls if l['sh']], ppt // 2)
            parts = {a: b for a, b in parts.items() if b}
            if parts: out[k] = parts; seen[sig] = k
    except Exception as e: return t, name, {}, repr(e)
    return t, name, out, None

def tilejob(a):
    name, p = a; va = p.get('variants') or {}; m = va.get('material_background')
    try:
        if m:
            im = load(m['picture']); k = num(m.get('scale'), 1) * 2
            w, h = max(1, round(im.width * k / 64)), max(1, round(im.height * k / 64)); w, h = min(w, 16), min(h, 16)
            im = im.crop((0, 0, round(w * 64 / k), round(h * 64 / k))).resize((w * 64, h * 64), Image.LANCZOS); kind = 1
        else:
            ms = va.get('main') or []; q = next((x for x in ms if num(x.get('size'), 1) == 1), None)
            if not q: return name, None
            im = load(q['picture']); c = round(32 / num(q.get('scale'), 1)); w = min(int(num(q.get('count'), 1)), 8, im.width // c); h = 1; y = int(num(q.get('y')))
            im = im.crop((0, y, w * c, y + c)).resize((w * 64, 64), Image.LANCZOS); kind = 0
        im = im.convert('RGBA'); return name, (kind, w, h, im.size, im.tobytes())
    except Exception: return name, None

SAVER, SAVES = ThreadPoolExecutor(4), []
def save(im, path):   # full size for close up, half size for everything else
    im.save(path + '.webp', quality=92, alpha_quality=95, method=2, exact=True)
    im.convert('RGBa').resize((PAGE // 2, PAGE // 2), Image.BOX).convert('RGBA').save(path + 'h.webp', quality=92, alpha_quality=95, method=2)
class Atlas:
    def __init__(s, out, tag): s.out, s.tag, s.n, s.im = out, tag, -1, None; s.new()
    def new(s): s.flush(); s.n += 1; s.im = Image.new('RGBA', (PAGE, PAGE)); s.x = s.y = s.row = 0
    def flush(s):
        if s.im: SAVES.append(SAVER.submit(save, s.im, f'{s.out}/{s.tag}{s.n}'))
    def add(s, im, wrap=False):
        W, H = [(n + 2 * PAD + 7) // 8 * 8 for n in im.size]
        if s.x + W > PAGE: s.x, s.y, s.row = 0, s.y + s.row, 0
        if s.y + H > PAGE: s.new()
        x, y = s.x + PAD, s.y + PAD
        if wrap:
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    q = im.crop((im.width - PAD if dx < 0 else 0, im.height - PAD if dy < 0 else 0, PAD if dx > 0 else im.width, PAD if dy > 0 else im.height))
                    s.im.paste(q, (x + (-PAD if dx < 0 else im.width if dx > 0 else 0), y + (-PAD if dy < 0 else im.height if dy > 0 else 0)))
        else: s.im.paste(im, (x, y))
        s.x += W; s.row = max(s.row, H); return s.n, x, y

def color(c):
    if not c: return None
    c = [num(c.get(k), 0) for k in 'rgb'] if isinstance(c, dict) else c[:3]
    return [int(x if max(c) > 1 else x * 255) for x in c]

def icon(p):      # 64 x 64, from one picture or several on top of each other
    out = Image.new('RGBA', (64, 64))
    for l in p.get('icons') or [p]:
        im = load(l.get('icon') or p.get('icon') or '')
        if im is None: continue
        n = int(num(l.get('icon_size'), num(p.get('icon_size'), 64))); w = max(1, round(n * num(l.get('scale'), 32 / n) * 2)); im = im.crop((0, 0, n, n)).resize((w, w), Image.LANCZOS)
        c = l.get('tint')
        if c:
            c = [num(c.get(k), 0 if k != 'a' else 1) for k in 'rgba'] if isinstance(c, dict) else (list(c) + [1])[:4]
            if max(c) > 1: c = [v / 255 for v in c]
            im = Image.merge('RGBA', [b.point(lambda v, q=q: int(v * min(q, 1))) for b, q in zip(im.split(), c)])
        sx, sy = xy(l.get('shift')); at = Image.new('RGBA', (64, 64)); at.paste(im, (round(32 + sx * 2 - w / 2), round(32 + sy * 2 - w / 2))); out.alpha_composite(at)
    return out
def ends(p):      # where red and green wires are tied on: [red x, red y, green x, green y] for each direction; a second list for a combinator's output
    def one(c):
        w = find(c, 'points.wire') or find(c, 'wire') or {}
        return [round(q, 3) for k in ('red', 'green') for q in xy(w.get(k))]
    def every(c): return [one(q) for q in (c if isinstance(c, list) else [c])]
    if p.get('input_connection_points'): return [every(p['input_connection_points']), every(p.get('output_connection_points'))]
    c = p.get('circuit_connector') or p.get('circuit_wire_connection_points') or p.get('circuit_wire_connection_point') or (p.get('connection_points') if p.get('type') == 'electric-pole' else None)
    return [every(c)] if c else None
def altspec(p):      # where the game puts this building's alt mode icons: m main icon, i rows of icons by inventory, o where a drill drops
    q, a = p.get('icon_draw_specification') or {}, {}
    if q: a['m'] = [num(q.get('scale'), 1), num(q.get('scale_for_many'), 1), *xy(q.get('shift'))]
    if p.get('show_recipe_icon') is False or p.get('show_fluid_icon') is False: a['h'] = 1
    if xy(p.get('vector_to_place_result')) != (0, 0): a['o'] = xy(p['vector_to_place_result'])
    b, l = p.get('selection_box'), p.get('icons_positioning')
    if isinstance(b, list) and len(b) > 1: a['w'] = max(1, int((xy(b[1])[0] - xy(b[0])[0]) / .75 + .01))
    if isinstance(l, list): a['i'] = {str(g['inventory_index']): [num(g.get('scale'), .5), num(g.get('separation_multiplier'), 1.1), *(xy(g['shift']) if 'shift' in g else (0, .7)), num(g.get('max_icons_per_row')), num(g.get('multi_row_initial_height_modifier'), -.1)] for g in l if isinstance(g, dict) and 'inventory_index' in g}
    return a if a.keys() - {'w'} or p.get('type') in ('assembling-machine', 'furnace', 'lab', 'beacon') else None

def drawn(d, at):      # pictures that mods draw with their scripts while the game runs, like the lights of disco labs
    live, out = set(), {}
    for m, z in MODS.items():
        z, _ = modzip(z)
        if any(n.endswith('.lua') and b'rendering.draw_' in z.read(n) for n in z.namelist()): live.add(m)
    for t in ('animation', 'sprite'):
        for n, p in d.get(t, {}).items():
            fs = re.findall(r'"filename": "__(.+?)__/', json.dumps(p))
            if not fs or not live & set(fs): continue
            glow = [q for q in p.get('layers') or [p] if q.get('blend_mode') in ('additive', 'additive-soft')]
            plain = lambda q: {k: v for k, v in q.items() if k not in ('blend_mode', 'draw_as_glow', 'draw_as_light')}
            q = {**plain(p), **({'layers': [plain(l) for l in p['layers']]} if 'layers' in p else {})}; first = (p.get('layers') or [p])[0]; frames = min(64, int(num(first.get('frame_count'), 1)) * int(num(first.get('direction_count'), 1)))
            ls = layers(q, frame=0)
            if not ls or max(max(l['w'], l['h']) * l['k'] for l in ls) > 640: continue      # whole planets behind a platform are too big for the map
            v = {}
            for i in range(frames):
                b = compose(layers(q, frame=i))
                if b: v[i] = [*at.add(Image.frombytes('RGBA', b[4], b[5])), *b[4], *[round(k, 3) for k in b[:4]]]
            if v: out[n] = {'v': v, 'n': frames, 'sp': num(first.get('animation_speed'), 1), **({'add': 1} if glow else {})}
    return out

def items(d, out):      # items, plus "r:" recipes and "f:" fluids for alt mode
    at, got = Atlas(out, 'i'), {}
    for t, ps in d.items():
        for n, p in ps.items():
            if isinstance(p, dict) and 'stack_size' in p and (p.get('icon') or p.get('icons')):
                try: got[n] = [*at.add(icon(p))]
                except Exception as e: print('no icon for', n, e)
                if p.get('dark_background_icon') or p.get('dark_background_icons'):      # coal: a lighter picture for alt mode
                    got['d:' + n] = [*at.add(icon({**p, 'icon': p.get('dark_background_icon'), 'icons': p.get('dark_background_icons'), 'icon_size': p.get('dark_background_icon_size', p.get('icon_size', 64))}))]
    for n, p in d.get('fluid', {}).items(): got['f:' + n] = [*at.add(icon(p))]
    for n, p in d.get('recipe', {}).items():
        if p.get('icon') or p.get('icons'): got['r:' + n] = [*at.add(icon(p))]; continue
        rs = [q for q in p.get('results') or [] if isinstance(q, dict)]; m = p.get('main_product') or (rs[0].get('name') if rs else n)
        k = got.get(m) or got.get(f'f:{m}') or got.get(n)
        if k: got['r:' + n] = k
    for n, p in d.get('virtual-signal', {}).items():
        if p.get('icon') or p.get('icons'): got['s:' + n] = [*at.add(icon(p))]
    for k, f in (('>', 'indication-arrow'), ('~', 'fluid-indication-arrow'), ('=', 'fluid-indication-arrow-both-ways')):     # one for each direction
        a, c = load(f'__core__/graphics/arrows/{f}.png'), Image.new('RGBA', (64, 64)); c.paste(a, ((64 - a.width) // 2, (64 - a.height) // 2))
        for q in range(4): got[f'{k}{q}'] = [*at.add(c.rotate(-90 * q))]
    at.flush(); return got

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    for a in ('game', 'mods', 'dump'): ap.add_argument('--' + a, required=True)
    ap.add_argument('--out', default='cache/sprites'); o = ap.parse_args(); t0 = time.time()
    d = json.load(open(o.dump, encoding='utf8')); os.makedirs(o.out, exist_ok=True)
    for f in glob.glob(o.out + '/*.webp'): os.remove(f)
    jobs = [(t, n, p) for t, ps in d.items() if t not in SKIP for n, p in ps.items()
            if isinstance(p, dict) and (t in ('optimized-decorative', 'asteroid-chunk') or 'collision_box' in p or 'selection_box' in p) and 'stack_size' not in p]
    uc = d['utility-constants']['default']['chart']; bytype = uc.get('default_friendly_color_by_type', {}); default = color(uc.get('default_friendly_color')) or [0, 96, 145]
    ents, cols, bad = {}, {}, []
    for t, n, p in jobs:
        cols[n] = color(p.get('map_color') or p.get('friendly_map_color') or bytype.get(t) or uc.get('default_color_by_type', {}).get(t)) or (None if t.startswith('simple-entity') else default)
        if t in ('unit-spawner', 'turret'): cols[n] = color(p.get('enemy_map_color')) or [255, 25, 25]
    workers = max(2, min(8, (os.cpu_count() or 4) - 2))
    with ProcessPoolExecutor(workers, initializer=setup, initargs=(o.game, o.mods)) as ex:
        tiles, at = {}, Atlas(o.out, 't')
        tr = list(ex.map(tilejob, d['tile'].items(), chunksize=4))
        for n, r in sorted((x for x in tr if x[1]), key=lambda x: -x[1][3][1]):
            k, w, h, size, b = r; pg, x, y = at.add(Image.frombytes('RGBA', size, b), True); tiles[n] = [pg, x, y, k, w, h]
        setup(o.game, o.mods); hulls = {}      # what hangs below the lower edge of a space platform
        for n, p in d['tile'].items():
            q = (((p.get('variants') or {}).get('transition') or {}).get('background_layout') or {}).get('side') if isinstance((p.get('variants') or {}).get('transition'), dict) else None
            im = load(q['spritesheet']) if q else None
            if im is None or num(q.get('scale'), 1) != .5: continue
            k = min(16, int(num(q.get('count'), 1))); im = im.crop((0, 0, k * 64, int(num(q.get('tile_height'), 1)) * 64)).convert('RGBA'); hh = -(-(im.getbbox() or (0, 0, 0, 0))[3] // 32) * 32
            if hh: hulls[n] = [*at.add(im.crop((0, 0, k * 64, hh))), k, hh]
        at.flush(); pages, at = at.n + 1, Atlas(o.out, 'e')
        for t, n, out, err in ex.map(job, sorted(jobs, key=lambda j: (j[0], j[1])), chunksize=2):
            if err: bad.append((n, err))
            if not out: bad.append((n, t)); continue
            e = ents[n] = {'t': t, 'v': {}}
            if color(d[t][n].get('color')): e['c'] = [q / 255 for q in color(d[t][n]['color'])]
            if t in ('tree', 'plant') and d[t][n].get('colors'): e['cs'] = [[round(q / 255, 3) for q in color(c)] for c in d[t][n]['colors']]
            if t == 'electric-pole': e['wp'] = [xy(c['wire'].get('copper')) for c in d[t][n]['connection_points']]
            if t == 'optimized-decorative' and d[t][n].get('render_layer') == 'decals': e['flat'] = 1
            if isinstance(d[t][n].get('speed'), (int, float)): e['sp'] = d[t][n]['speed']
            a, w = altspec(d[t][n]), ends(d[t][n])
            if a: e['a'] = a
            if w: e['cw'] = w
            q = d[t][n]; w = [q.get('vertical_window_bounding_box'), q.get('horizontal_window_bounding_box')] if t in ('pipe', 'infinity-pipe') else [q.get('window_bounding_box')] if t == 'storage-tank' else None
            if w and all(w): e['w'] = [[*xy(b[0]), *xy(b[1])] for b in w]
            if t == 'agricultural-tower' and find(q, 'crane.origin'): e['co'] = find(q, 'crane.origin')
            for k, parts in out.items():
                e['v'][k] = parts if isinstance(parts, str) else {a: [*at.add(Image.frombytes('RGBA', b[4], b[5])), *b[4], *[round(q, 3) for q in b[:4]]] for a, b in parts.items()}
        setup(o.game, o.mods); extra = drawn(d, at); at.flush()
    its = items(d, o.out)
    for f in SAVES: f.result()
    alltiles = {n: {'c': color(p.get('map_color')) or [0, 0, 0], 'l': num(p.get('layer')), 's': None if n == 'empty-space' else tiles.get(n), 'h': int('minable' in p), **({'u': hulls[n]} if n in hulls else {})} for n, p in d['tile'].items()}
    fl = {n: [[round(v / 255, 3) for v in color(p.get(k)) or [128, 128, 128]] for k in ('base_color', 'flow_color')] for n, p in d['fluid'].items()}
    sel = lambda p: [round(num(q), 2) for c in (p.get('selection_box') or p.get('collision_box') or [[0, 0], [0, 0]])[:2] for q in xy(c)]
    json.dump({'drawn': extra, 'items': its, 'fluids': fl, 'sel': {n: sel(p) for t, n, p in jobs if t not in ('cliff', 'optimized-decorative') and n in ents}, 'page': PAGE, 'tilePages': pages, 'pages': at.n + 1, 'tiles': alltiles, 'ents': ents, 'colors': cols, 'types': {n: t for t, n, _ in jobs}, 'boxes': {n: [round(num(q), 2) for c in (p.get('collision_box') or [[0, 0], [0, 0]])[:2] for q in xy(c)] for _, n, p in jobs}}, open(o.out + '/sprites.json', 'w'), separators=(',', ':'))
    print(f'{len(ents)} things, {len(tiles)} ground types, {time.time() - t0:.0f} s')
if __name__ == '__main__': main()

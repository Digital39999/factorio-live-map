"""Takes the game's own window skin, fonts, icons and wording, so the windows on the map look like the ones in the game.
Usage: python tools/build_gui.py --game S:/Factorio --mods path/to/mods --dump path/to/script-output      (setup.py does this)"""
import argparse, base64, glob, io, json, os, re, shutil, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_sprites as B
from build_sprites import Atlas, color, icon, load, num, setup
from PIL import Image
SKIN = '__core__/graphics/gui-new.png'
# places in the game's skin sheet (from its style.lua): left, top, and where the middle comes from when it is another colour
PIECES = {'frame': (0, 0), 'deep': (17, 0, 42, 8), 'shallow': (17, 0, 76, 8), 'deepin': (85, 0, 42, 8), 'light': (68, 0), 'card': (34, 0), 'btn': (0, 17), 'btnhover': (34, 17), 'btnclick': (51, 17),
          'btnoff': (17, 17), 'btnon': (225, 17), 'item': (208, 17), 'tab': (102, 0), 'tabon': (136, 0), 'tabhover': (153, 0), 'bar': (296, 48), 'fill': (313, 48), 'techbar': (296, 39, 300, 43),
          **{f'tech{n}{k}': (x, y) for n, y in (('can', 136), ('next', 153), ('no', 170), ('done', 187)) for k, x in (('', 296), ('on', 312), ('foot', 347), ('level', 381), ('range', 397))}}
SLOTS = {'slot': (0, 424), 'slothover': (80, 424), 'slotbtn': (0, 736), 'slotbtnhover': (80, 736), 'slotbtnclick': (160, 736)}
TILES = {'tileslot': (40, 40), 'tilerow': (278, 56), 'tiletech': (72, 100), 'tileplan': (400, 36)}
SPRITES = ['starmap_platform_moving', 'starmap_platform_stopped', 'starmap_platform_stacked', 'close', 'clock', 'status_working', 'status_not_working', 'status_yellow', 'status_inactive', 'status_blue', 'side_menu_production_icon', 'side_menu_train_icon', 'side_menu_space_platforms_icon',
           'side_menu_technology_icon', 'warning_icon', 'no_path_icon', 'destination_full_icon', 'play', 'recipe_arrow', 'questionmark', 'space_age_icon', 'search', 'list_view', 'side_menu_logistic_networks_icon', 'side_menu_alerts_config_icon', 'check_mark',
           'danger_icon', 'destroyed_icon', 'ammo_icon', 'fuel_icon', 'not_enough_repair_packs_icon', 'not_enough_construction_robots_icon', 'no_building_material_icon', 'no_storage_space_icon', 'no_platform_storage_space_icon', 'no_roboport_storage_space_icon', 'fluid_mixing_icon']
WORDS = ['gui-electric-network', 'gui-train-state', 'gui-trains', 'gui-train', 'gui-train-wait-condition-description', 'gui-technology', 'gui-technology-queue', 'gui-technologies-list', 'gui-technology-preview',
         'gui-space-platforms', 'gui-space-platform', 'gui-map-view-settings', 'gui-current-research', 'space-platform-state', 'gui-production', 'gui-kills', 'gui-logistic', 'gui-alert-tooltip', 'alerts-config-gui', 'entity-status']

def uri(im):
    b = io.BytesIO(); im.save(b, 'PNG', optimize=True); return 'data:image/png;base64,' + base64.b64encode(b.getvalue()).decode()
def nine(im, w, h, c=8):      # stretches a 17 x 17 piece the way the game does
    out = Image.new('RGBA', (w, h)); xs = [(0, c, 0, c), (c, 1, c, w - 2 * c), (c + 1, c, w - c, c)]; ys = [(0, c, 0, c), (c, 1, c, h - 2 * c), (c + 1, c, h - c, c)]
    for sx, sw, dx, dw in xs:
        for sy, sh, dy, dh in ys: out.paste(im.crop((sx, sy, sx + sw, sy + sh)).resize((dw, dh), Image.NEAREST), (dx, dy))
    return out
def words(game):
    out, sec = {}, ''
    for f in (game + '/data/core/locale/en/core.cfg', game + '/data/space-age/locale/en/space-age.cfg'):
        if not os.path.exists(f): continue
        for l in open(f, encoding='utf8'):
            l = l.rstrip('\n')
            if l.startswith('['): sec = l[1:].split(']')[0]
            elif '=' in l and sec in WORDS: k, _, v = l.partition('='); out.setdefault(sec, {})[k] = v
    return out

def watts(v):      # "150kW" -> 150000
    m = re.match(r'([\d.]+)\s*([kKMGTPEZY]?)', str(v or '')); return float(m[1]) * 1000 ** ' kMGTPEZY'.index(m[2].replace('K', 'k') or ' ') if m else 0
def unit(v, u):
    i = 0
    while v >= 999.5 and i < 8: v /= 1000; i += 1
    return f'{v:.4g} {" kMGTPEZY"[i].strip()}{u}'
def about(d, dump):
    """What the panel on the right says about every building, item, recipe and fluid. All of it is fixed, so the game is never asked."""
    def told(f):
        q = f'{dump}/{f}-locale.json'; v = json.load(open(q, encoding='utf8')).get('descriptions', {}) if os.path.exists(q) else {}
        return {n: t for n, t in v.items() if t and not t.startswith('Unknown key') and 'KEY-CODE' not in t}
    lst = lambda v: v if isinstance(v, list) else []
    n4 = lambda v: f'{v:.4g}' if v < 10000 else f'{round(v):,}'
    out, desc = {'i': {}, 'e': {}, 'r': {}, 'f': {}}, {k: told(f) for k, f in (('i', 'item'), ('e', 'entity'), ('r', 'recipe'), ('f', 'fluid'))}
    by, makes, ammo = {}, {}, {}
    q = f'{dump}/damage-type-locale.json'; dn = json.load(open(q, encoding='utf8'))['names'] if os.path.exists(q) else {}
    kind = lambda t: (dn.get(t) or t).capitalize()
    # damage hides a few levels deep: an action delivers a projectile, whose own action does the damage
    LINKS = {'projectile': ('projectile', 'artillery-projectile'), 'stream': ('stream',), 'beam': ('beam',), 'entity_name': ('fire', 'smoke-with-trigger', 'sticker')}
    def hits(v, out, far=0, times=1, seen=()):
        if isinstance(v, list): [hits(q, out, far, times, seen) for q in v]
        elif isinstance(v, dict):
            far = max(far, num(v.get('radius'))) if v.get('type') == 'area' else far; times *= num(v.get('repeat_count'), 1) if 'action_delivery' in v or v.get('type') in ('direct', 'area') else 1
            if v.get('type') == 'damage' and isinstance(v.get('damage'), dict) and num(v['damage'].get('amount')) > 0:
                k = (v['damage'].get('type', 'physical'), far); out[k] = out.get(k, 0) + v['damage']['amount'] * times
            for k, w in v.items():
                if isinstance(w, (dict, list)) and k not in ('sound', 'animation', 'sprites'): hits(w, out, far, times, seen)
                elif k in LINKS and isinstance(w, str) and w not in seen and (k != 'entity_name' or v.get('type') in ('create-fire', 'create-sticker', 'create-smoke')):
                    for t in LINKS[k]:
                        p = d.get(t, {}).get(w)
                        if p: hits([p.get(q) for q in ('action', 'final_action', 'initial_action')], out, far, times, seen + (w,))
        return out
    def damage(v, by=1): return [[kind(t), n4(a * by) + (f' in a {f:.3g} tile radius' if f else '')] for (t, f), a in sorted(hits(v, {}).items(), key=lambda q: -q[1])][:8]
    def resist(p):
        l = [[kind(r['type']), ' / '.join(([n4(r['decrease'])] if num(r.get('decrease')) else []) + ([f"{r['percent']:.3g}%"] if num(r.get('percent')) else []))] for r in lst(p.get('resistances')) if num(r.get('decrease')) or num(r.get('percent'))]
        return [['Resistances', l]] if l else []
    def shoots(a):      # what a gun, a turret or an enemy does with every shot
        R = []
        if num(a.get('range')): R.append(['Range', n4(a['range'])])
        if num(a.get('min_range')): R.append(['Minimum range', n4(a['min_range'])])
        if num(a.get('cooldown')): R.append(['Shooting speed', f"{60 / a['cooldown']:.3g}/s"])
        return R
    ages = lambda t: f'{t / 3600:.3g} min' if t >= 3600 else f'{t / 60:.3g} s'
    for n, p in d.get('ammo', {}).items():
        if not p.get('hidden'): ammo.setdefault(p.get('ammo_category'), []).append(n)
    for t in ('assembling-machine', 'furnace', 'rocket-silo'):
        for n, p in d.get(t, {}).items():
            if not p.get('hidden'):
                for c in lst(p.get('crafting_categories')): by.setdefault(c, []).append(n)
    for n, p in d['recipe'].items():
        if p.get('parameter') or p.get('hidden') and not n.endswith('-recycling'): continue
        side = lambda k: [[q['name'], q.get('amount') if q.get('amount') is not None else [q.get('amount_min', 0), q.get('amount_max', 0)], 'f' if q.get('type') == 'fluid' else 'i', num(q.get('probability'), 1)] for q in lst(p.get(k)) if isinstance(q, dict)]
        r = out['r'][n] = {'in': side('ingredients'), 'out': side('results'), 't': num(p.get('energy_required'), .5), 'by': list(dict.fromkeys(m for c in lst(p.get('categories')) or [p.get('category', 'crafting')] for m in by.get(c, [])))[:8]}
        if not n.endswith('-recycling'):
            for q in r['out']: makes.setdefault((q[2], q[0]), []).append(n)
    best = lambda k, n: n if n in makes.get((k, n), []) else next(iter(makes.get((k, n), [])), None)
    for t, ps in d.items():
        for n, p in ps.items():
            if not isinstance(p, dict): continue
            if 'stack_size' in p:
                o = {'rows': [['Stack size', n4(p['stack_size'])]]}; add = lambda a, b: o['rows'].append([a, b])
                if p.get('fuel_value'): add('Fuel value', unit(watts(p['fuel_value']), 'J'))
                if num(p.get('fuel_acceleration_multiplier'), 1) != 1: add('Vehicle acceleration', f"{p['fuel_acceleration_multiplier'] * 100:.4g}%")
                if num(p.get('fuel_top_speed_multiplier'), 1) != 1: add('Vehicle top speed', f"{p['fuel_top_speed_multiplier'] * 100:.4g}%")
                if p.get('spoil_ticks'): add('Spoils after', ages(p['spoil_ticks']))
                sec = o['sec'] = []; q = p.get('ammo_type') or {}
                if t == 'ammo':
                    if num(p.get('magazine_size'), 1) > 1: add('Magazine size', n4(p['magazine_size']))
                    l = damage(q); l and sec.append(['Damage', l])
                if t == 'gun': o['rows'] += shoots(p.get('attack_parameters') or {}); o['ammo'] = [m for c in lst((p.get('attack_parameters') or {}).get('ammo_categories')) or [(p.get('attack_parameters') or {}).get('ammo_category')] for m in ammo.get(c, [])]
                if t == 'capsule':
                    a = (p.get('capsule_action') or {}).get('attack_parameters') or {}; o['rows'] += shoots(a); l = damage(a); l and sec.append(['Damage', l])
                    heal = re.search(r'"amount": -([\d.]+)', json.dumps(a)); heal and add('Heals', heal[1])
                if t == 'armor':
                    if num(p.get('inventory_size_bonus')): add('Inventory size bonus', f"+{p['inventory_size_bonus']}")
                    w = d.get('equipment-grid', {}).get(p.get('equipment_grid')); w and add('Equipment grid', f"{w['width']}×{w['height']}"); sec += resist(p)
                if t == 'repair-tool' and num(p.get('speed')): add('Repair speed', n4(p['speed']))
                if isinstance(p.get('plant_result'), str):
                    w = d.get('plant', {}).get(p['plant_result']) or {}; o['grows'] = p['plant_result']; w.get('growth_ticks') and add('Grows in', ages(w['growth_ticks']))
                w = next((v[p['place_as_equipment_result']] for k, v in d.items() if k.endswith('-equipment') and p.get('place_as_equipment_result') in v), None) if isinstance(p.get('place_as_equipment_result'), str) else None
                if w:
                    s = w.get('shape') or {}; s and add('Size', f"{s.get('width')}×{s.get('height')}"); e = w.get('energy_source') or {}
                    if w.get('power'): add('Maximum energy output', unit(watts(w['power']), 'W'))
                    if w.get('energy_consumption'): add('Energy consumption', unit(watts(w['energy_consumption']), 'W'))
                    if num(w.get('max_shield_value')): add('Shield', n4(w['max_shield_value'])); add('Energy per shield point', unit(watts(w['energy_per_shield']), 'J'))
                    if num(w.get('movement_bonus')): add('Movement speed', f"+{w['movement_bonus'] * 100:.3g}%")
                    if num(w.get('robot_limit')): add('Robot limit', n4(w['robot_limit'])); add('Construction area', f"{num(w.get('construction_radius')) * 2:.4g}×{num(w.get('construction_radius')) * 2:.4g}")
                    if e.get('buffer_capacity'): add('Energy capacity', unit(watts(e['buffer_capacity']), 'J'))
                    if w.get('attack_parameters'): o['rows'] += shoots(w['attack_parameters']); l = damage(w['attack_parameters'], num(w['attack_parameters'].get('damage_modifier'), 1)); l and sec.append(['Damage', l])
                if not sec: del o['sec']
                if not o.get('ammo'): o.pop('ammo', 0)
                if isinstance(p.get('spoil_result'), str): o['spoil'] = p['spoil_result']
                for k, v in (p.get('effect') or {}).items():
                    if isinstance(v, (int, float)) and v: add({'consumption': 'Energy consumption'}.get(k, k.capitalize()), f'{v * 100:+.3g}%')
                if p.get('place_result'): o['e'] = p['place_result']
                if best('i', n): o['r'] = best('i', n)
                if len(makes.get(('i', n), [])) > 1: o['more'] = [q for q in makes[('i', n)] if q != o['r']][:10]
                if desc['i'].get(n): o['d'] = desc['i'][n]
                out['i'][n] = o
            elif 'collision_box' in p or 'selection_box' in p or t == 'asteroid-chunk':
                if t in ('corpse', 'optimized-decorative', 'explosion', 'projectile', 'smoke-with-trigger'): continue
                R = []; add = lambda a, b: R.append([a, b]); has = lambda k: isinstance(p.get(k), (int, float)) and p[k]
                if has('max_health') and t != 'resource': add('Health', n4(p['max_health']))
                es = p.get('energy_source') or {}
                if has('crafting_speed'): add('Crafting speed', n4(p['crafting_speed']))
                if has('mining_speed'): add('Mining speed', n4(p['mining_speed']))
                if has('researching_speed'): add('Research speed', n4(p['researching_speed']))
                if t in ('transport-belt', 'underground-belt', 'splitter', 'loader', 'loader-1x1', 'linked-belt') and has('speed'): add('Belt speed', f"{p['speed'] * 480:.4g} items/s")
                if t == 'underground-belt' and has('max_distance'): add('Maximum length', n4(p['max_distance']))
                if t == 'inserter' and has('rotation_speed'): add('Rotation speed', f"{p['rotation_speed'] * 21600:.4g}°/s")
                for k, a in (('energy_usage', 'Energy consumption'), ('energy_usage_per_tick', 'Energy consumption'), ('energy_consumption', 'Energy consumption'), ('production', 'Maximum energy output'), ('max_power_output', 'Maximum energy output')):
                    if p.get(k) and watts(p[k]): add(a, unit(watts(p[k]) * (60 if k == 'energy_usage_per_tick' and str(p[k]).endswith('J') else 1), 'W')); 
                if t == 'generator' and not p.get('max_power_output') and has('fluid_usage_per_tick'): add('Maximum energy output', unit(p['fluid_usage_per_tick'] * 60 * 200 * (num(p.get('maximum_temperature'), 165) - 15) * num(p.get('effectivity'), 1), 'W'))
                if es.get('drain'): add('Drain', unit(watts(es['drain']), 'W'))
                if t == 'accumulator': add('Energy capacity', unit(watts(es.get('buffer_capacity')), 'J')); add('Energy input and output', unit(watts(es.get('output_flow_limit')), 'W'))
                for k, v in (es.get('emissions_per_minute') or {}).items() if isinstance(es.get('emissions_per_minute'), dict) else ():
                    if v: add(k.capitalize(), f'{v:.4g}/min')
                if has('module_slots'): add('Module slots', n4(p['module_slots']))
                if has('distribution_effectivity'): add('Distribution efficiency', f"{p['distribution_effectivity'] * 100:.4g}%")
                if has('inventory_size'): add('Storage size', n4(p['inventory_size']))
                fb = p.get('fluid_box') or {}
                if num(fb.get('volume')): add('Fluid capacity', n4(fb['volume']))
                if has('pumping_speed'): add('Pumping speed', f"{p['pumping_speed'] * 60:.5g}/s")
                if has('supply_area_distance'): add('Supply area', f"{p['supply_area_distance'] * 2:.4g}×{p['supply_area_distance'] * 2:.4g}")
                if has('maximum_wire_distance'): add('Wire reach', n4(p['maximum_wire_distance']))
                if t == 'roboport': add('Logistic area', f"{num(p.get('logistics_radius')) * 2:.4g}×{num(p.get('logistics_radius')) * 2:.4g}"); add('Construction area', f"{num(p.get('construction_radius')) * 2:.4g}×{num(p.get('construction_radius')) * 2:.4g}")
                a = p.get('attack_parameters') or (d['gun'].get(p.get('gun')) or {}).get('attack_parameters') or {}
                if num(a.get('range')): R += shoots(a)
                if t in ('unit', 'spider-unit', 'segmented-unit', 'combat-robot', 'construction-robot', 'logistic-robot') and (has('movement_speed') or has('speed')): add('Speed', f"{(num(p.get('movement_speed')) or num(p.get('speed'))) * 216:.3g} km/h")
                if has('healing_per_tick'): add('Health recovery', f"{p['healing_per_tick'] * 60:.3g}/s")
                if p.get('max_energy') and 'robot' in t: add('Battery', unit(watts(p['max_energy']), 'J'))
                if has('max_payload_size') and t == 'logistic-robot': add('Carries', n4(p['max_payload_size']))
                if has('growth_ticks'): add('Grows in', ages(p['growth_ticks']))
                m = p.get('minable') or {}
                if t in ('resource', 'tree', 'plant', 'simple-entity', 'fish', 'asteroid-chunk') and num(m.get('mining_time')): add('Mining time', f"{m['mining_time']:.3g} s")
                if t == 'resource' and num(m.get('fluid_amount')): add('Needs', f"{m['required_fluid'].replace('-', ' ')}, {m['fluid_amount']:.3g} for every 10")
                if t in ('locomotive', 'cargo-wagon', 'fluid-wagon', 'artillery-wagon', 'car') and has('weight'): add('Weight', n4(p['weight']))
                if t in ('locomotive', 'cargo-wagon', 'fluid-wagon', 'artillery-wagon') and has('max_speed'): add('Maximum speed', f"{p['max_speed'] * 216:.4g} km/h")
                if t == 'radar': add('Long-range scanning', f"{num(p.get('max_distance_of_sector_revealed')) * 2 + 1:.0f}×{num(p.get('max_distance_of_sector_revealed')) * 2 + 1:.0f} chunks")
                o = {'rows': R}
                if t == 'lab': o['takes'] = lst(p.get('inputs'))
                sec = resist(p); l = damage(a, num(a.get('damage_modifier'), 1)); l and sec.insert(0, ['Damage', l])
                if t in ('land-mine', 'asteroid'): l = damage(p.get('action')); l and sec.insert(0, ['Damage', l])
                if sec: o['sec'] = sec
                l = [q for c in lst(a.get('ammo_categories')) or [a.get('ammo_category')] for q in ammo.get(c, [])] if 'turret' in t or t == 'artillery-wagon' else []
                if l: o['ammo'] = l
                if t in ('resource', 'tree', 'plant', 'simple-entity', 'fish', 'asteroid-chunk'):
                    l = [[q['name'], q.get('amount') if q.get('amount') is not None else [q.get('amount_min', 0), q.get('amount_max', 0)], 'f' if q.get('type') == 'fluid' else 'i', num(q.get('probability'), 1)] for q in lst(m.get('results')) if isinstance(q, dict)] or ([[m['result'], num(m.get('count'), 1), 'i', 1]] if isinstance(m.get('result'), str) else [])
                    if l: o['gives'] = l
                if desc['e'].get(n): o['d'] = desc['e'][n]
                if len(o) > 1 or R: out['e'].setdefault(n, o)
    for n, p in d['fluid'].items():
        o = out['f'][n] = {'rows': [['Default temperature', f"{num(p.get('default_temperature')):.4g} °C"]]}
        if p.get('fuel_value'): o['rows'].append(['Fuel value', unit(watts(p['fuel_value']), 'J')])
        if best('f', n): o['r'] = best('f', n)
        if desc['f'].get(n): o['d'] = desc['f'][n]
    PROPS = {'day-night-cycle': ('Day night cycle', lambda v: ages(v)), 'gravity': ('Gravity', lambda v: f'{v:.4g} m/s²'), 'magnetic-field': ('Magnetic field', lambda v: f'{v:.4g} %'), 'pressure': ('Pressure', lambda v: f'{v:.4g} hPa'), 'robot-energy-usage': ('Robot energy usage', lambda v: f'×{v:.4g}'), 'solar-power': ('Solar power in atmosphere', lambda v: f'{v:.4g} %')}
    out['p'], base, dp = {}, {n: num(p.get('default_value')) for n, p in d.get('surface-property', {}).items()}, told('space-location')
    for t in ('planet', 'space-location'):
        for n, p in d.get(t, {}).items():
            o = out['p'][n] = {'rows': []}; s = p.get('surface_properties') or {}
            if t == 'planet': o['rows'] = [[a, f(num(s.get(k), base.get(k, 0)))] for k, (a, f) in PROPS.items() if k in s or k in base]
            sets = (p.get('map_gen_settings') or {}).get('autoplace_settings') or {}; has = lambda t: ((sets.get(t) or {}).get('settings') or {})
            kind = {m: t for t, ps in d.items() for m, q in ps.items() if isinstance(q, dict) and ('collision_box' in q or 'selection_box' in q)}
            o['has'] = [m for m in has('entity') if kind.get(m) not in (None, 'unit-spawner', 'turret', 'unit')] + sorted({'f:' + d['tile'][m]['fluid'] for m in has('tile') if d['tile'].get(m, {}).get('fluid')})
            if num(p.get('solar_power_in_space')): o['rows'].append(['Solar power in space', f"{p['solar_power_in_space']:.4g} %"])
            if dp.get(n): o['d'] = dp[n]
    for n, t in desc['r'].items():
        if n in out['r']: out['r'][n]['d'] = t
    return out

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    for a in ('game', 'mods', 'dump'): ap.add_argument('--' + a, required=True)
    ap.add_argument('--out', default='cache/sprites'); o = ap.parse_args(); setup(o.game, o.mods)
    d = json.load(open(o.dump + '/data-raw-dump.json', encoding='utf8')); skin = load(SKIN); g = {}
    for f in glob.glob(o.out + '/x*.webp'): os.remove(f)
    def piece(x, y, cx=None, cy=None, n=17):
        im = skin.crop((x, y, x + n, y + n))
        if cx is not None: im.putpixel((n // 2, n // 2), skin.getpixel((cx, cy)))
        return im
    pic = {k: piece(*v) for k, v in PIECES.items() if k != 'techbar'}
    g['skin'] = {k: uri(v) for k, v in pic.items()}
    g['skin'] |= {k: uri(skin.crop((x, y, x + 80, y + 80))) for k, (x, y) in SLOTS.items()}
    g['skin'] |= {k: uri(skin.crop((x, 132, x + 28, 160))) for k, x in (('check', 0), ('checkoff', 28), ('checkhover', 56))}
    groove, floor = piece(282, 17), skin.getpixel((42, 8))
    for k, (w, h) in TILES.items():
        im = Image.new('RGBA', (w * 2, h * 2), floor); q = nine(groove, w * 2 - 16, h * 2 - 16); im.alpha_composite(q, (8, 8)); g['skin'][k] = uri(im)
    drag = Image.new('RGBA', (8, 47)); drag.paste(skin.crop((192, 8, 200, 15)), (0, 0)); [drag.paste(skin.crop((200, 8, 208, 16)), (0, 7 + i * 8)) for i in range(4)]; drag.paste(skin.crop((208, 8, 216, 16)), (0, 39)); g['skin']['drag'] = uri(drag)
    us = d['utility-sprites']['default']
    for k in SPRITES:
        s = us.get(k); s = (s.get('layers') or [s])[0] if isinstance(s, dict) else None; im = load(s['filename']) if s and s.get('filename') else None
        if im is None: print('no picture', k); continue
        n = s.get('size'); w, h = (n if isinstance(n, list) else (n, n)) if n else (num(s.get('width'), im.width), num(s.get('height'), im.height)); x, y = B.xy(s.get('position')); x, y = int(num(s.get('x'), x)), int(num(s.get('y'), y))
        g['skin'][k.replace('_', '')] = uri(im.crop((x, y, x + int(w), y + int(h))))
    im = load('__core__/graphics/icons/mip/side-map-menu-buttons.png')
    for i, k in enumerate(('logistic', 'electric', 'turret', 'pollution')): g['skin']['map' + k] = uri(im.crop((0, i * 64, 64, i * 64 + 64)))
    for k, f in (('regular', 'Regular'), ('semibold', 'SemiBold'), ('bold', 'Bold')): shutil.copyfile(f'{o.game}/data/core/fonts/TitilliumWeb-{f}.ttf', f'{o.out}/{k}.ttf')
    # icons that are no items: technologies, planets, signals and things without an item
    at, tech, icons = Atlas(o.out, 'x'), {}, {}
    big = lambda p: ((lambda ls: [q for q in ls])(p.get('icons') or [p]))
    def shot(p, size):
        out = Image.new('RGBA', (size, size)); base = None
        for l in big(p):
            im = load(l.get('icon') or p.get('icon') or '')
            if im is None: continue
            n = int(num(l.get('icon_size'), num(p.get('icon_size'), 64))); base = base or n; k = num(l.get('scale'), 128 / n if p.get('type') == 'technology' else 32 / n) * (size / (128 if p.get('type') == 'technology' else 32)); w = max(1, round(n * k))
            im = im.crop((0, 0, n, n)).resize((w, w), Image.LANCZOS); t = l.get('tint')
            if t:
                t = [num(t.get(c), 1) for c in 'rgba'] if isinstance(t, dict) else (list(t) + [1])[:4]
                if max(t) > 1: t = [v / 255 for v in t]
                im = Image.merge('RGBA', [b.point(lambda v, q=q: int(v * min(q, 1))) for b, q in zip(im.split(), t)])
            sx, sy = B.xy(l.get('shift')); f = size / (128 if p.get('type') == 'technology' else 32); lay = Image.new('RGBA', (size, size)); lay.paste(im, (round(size / 2 + sx * f - w / 2), round(size / 2 + sy * f - w / 2))); out.alpha_composite(lay)
        return out
    arr = lambda v: v if isinstance(v, list) else []
    its = json.load(open(o.out + '/sprites.json'))['items']
    for n, p in d['technology'].items():
        if p.get('hidden'): continue
        u = p.get('unit') or {}
        t = tech[n] = {'i': [*at.add(shot(p, 128)), 128], 'pre': arr(p.get('prerequisites')), 'o': p.get('order', ''), 'ing': [[q[0], q[1]] if isinstance(q, list) else [q['name'], q['amount']] for q in arr(u.get('ingredients'))], 'time': num(u.get('time')),
                       'fx': [[e['type'], e.get('recipe') or e.get('space_location') or e.get('ammo_category') or e.get('turret_id') or '', e.get('modifier') if isinstance(e.get('modifier'), (int, float)) else e.get('change')] for e in arr(p.get('effects')) if isinstance(e, dict)]}
        if p.get('max_level') is not None: t['max'] = p['max_level']
        if p.get('upgrade') or num(p.get('max_level')) or p.get('max_level') == 'infinite': t['up'] = 1
        if p.get('research_trigger'): r = p['research_trigger']; q = r.get('item') or r.get('entity') or r.get('fluid'); t['trigger'] = [r['type'], q.get('name') if isinstance(q, dict) else q or '', num(r.get('count'), 1)]
    done = set()
    for t, ps in d.items():
        for n, p in ps.items():
            if not isinstance(p, dict) or not (p.get('icon') or p.get('icons')): continue
            k = 'p:' + n if t in ('planet', 'space-location') else 'v:' + n if t == 'virtual-signal' else 'e:' + n if ('collision_box' in p or 'selection_box' in p) and n not in its else None
            if k and k not in done:
                done.add(k)
                try: icons[k] = [*at.add(shot(p, 64)), 64]
                except Exception as e: print('no icon for', n, e)
    space = {'at': {}, 'sky': {}, 'ways': [[p['from'], p['to'], num(p.get('length'))] for p in d.get('space-connection', {}).values()]}
    for t in ('planet', 'space-location'):
        for n, p in d.get(t, {}).items():
            if p.get('hidden') or not (p.get('starmap_icon') or p.get('starmap_icons') or p.get('icon')): continue
            space['at'][n] = [num(p.get('distance')), num(p.get('orientation')), num(p.get('magnitude'), 1), 0 if p.get('draw_orbit') is False else 1, num(p.get('label_orientation'), .25), p.get('order', '')]
            if t == 'planet':      # how it looks from a platform: the ground, the clouds and what glows, each a picture of the whole planet
                mods = {str(p.get(k) or '').split('/')[0] for k in ('starmap_icon', 'icon')} | {'__space-age__'}; sky, file = {}, 'planet' + re.sub('[^a-z0-9]', '', n)
                for tag, end, wide in (('', '', 2048), ('c', '-cloud', 2048), ('l', '-emission', 1024)):
                    im = next((q for q in (load(f'{m}/graphics/space/{n}{end}.png') for m in sorted(mods) if m) if q is not None), None)
                    if im is not None and tag == 'c':      # only the thickest third of the cloud picture is cloud, the rest is clear sky
                        im = im.convert('RGBA'); q = im.getchannel('A'); v = sorted(q.resize((256, 128)).tobytes()); lo, hi = v[int(len(v) * .66)], max(v[int(len(v) * .97)], v[int(len(v) * .66)] + 1)
                        im.putalpha(q.point(lambda a: max(0, min(255, round((a - lo) * 255 / (hi - lo))))))
                    if im is not None: im.convert('RGBA' if tag == 'c' else 'RGB').resize((wide, wide // 2), Image.LANCZOS).save(f'{o.out}/{file}{tag}.webp', quality=86, method=4); sky[tag or 'g'] = 1
                if 'g' in sky: space['sky'][n] = {**sky, 'f': file}
            icons['s:' + n] = [*at.add(shot({'icon': p.get('starmap_icon') or p.get('icon'), 'icons': p.get('starmap_icons'), 'icon_size': num(p.get('starmap_icon_size'), 512 if p.get('starmap_icon') else 64)}, 256)), 256]
    s = us.get('starmap_star')
    if s and space['at']: icons['s:star'] = [*at.add(shot({'icon': s['filename'], 'icon_size': num(s.get('size'), 512)}, 256)), 256]
    at.flush()
    for f in B.SAVES: f.result()
    names = {}
    for k, f in (('i', 'item'), ('e', 'entity'), ('f', 'fluid'), ('r', 'recipe'), ('t', 'technology'), ('p', 'space-location'), ('v', 'virtual-signal'), ('q', 'quality'), ('m', 'ammo-category'), ('a', 'achievement')):
        q = f'{o.dump}/{f}-locale.json'
        if os.path.exists(q): names[k] = json.load(open(q, encoding='utf8'))['names']
    q = f'{o.dump}/technology-locale.json'; desc = json.load(open(q, encoding='utf8')).get('descriptions', {}) if os.path.exists(q) else {}
    for n, t in tech.items():
        if desc.get(n) and not desc[n].startswith('Unknown key'): t['d'] = desc[n]
    ranges = {}
    for t in ('ammo-turret', 'electric-turret', 'fluid-turret', 'artillery-turret'):
        for n, p in d.get(t, {}).items():
            a = p.get('attack_parameters') or (d['gun'].get(p.get('gun')) or {}).get('attack_parameters') or {}
            if a.get('range'): ranges[n] = [a['range'], num(a.get('min_range')), num(a.get('turn_range'), 1)]
    pol = d.get('airborne-pollutant', {}); ps = d['map-settings']['map-settings']['pollution']
    style = d['gui-style']['default']; graph = style['graph']
    c = lambda v: [*color(v), round((v.get('a', 255) if isinstance(v, dict) else (v + [255])[3]) / (255 if max(v.values() if isinstance(v, dict) else v) > 1 else 1), 3)]
    g |= {'icons': icons, 'techs': tech, 'names': names, 'words': words(o.game), 'ranges': ranges, 'ports': {n: [num(p.get('logistics_radius')), num(p.get('construction_radius'))] for n, p in d['roboport'].items()},
          'pollution': {'min': ps['min_to_show_per_chunk'], 'max': ps['expected_max_per_chunk'], 'colors': {n: c(p['chart_color']) for n, p in pol.items()}, 'on': {n: p.get('pollutant_type', 'pollution') for n, p in d.get('planet', {}).items()}},
          'lines': [color(v) for v in graph['line_colors']], 'turret': color(d['utility-constants']['default']['chart']['turret_range_color']),
          'logistic': list(load('__core__/graphics/visualization-logistic-radius.png').getpixel((5, 5))[:3]), 'construction': list(load('__core__/graphics/visualization-construction-radius.png').getpixel((5, 5))[:3])}
    g['space'] = space
    g['supply'] = {n: num(p.get('supply_area_distance')) for n, p in d['electric-pole'].items()}
    json.dump(about(d, o.dump), open(o.out + '/about.json', 'w', encoding='utf8'), separators=(',', ':'), ensure_ascii=False)
    json.dump(g, open(o.out + '/gui.json', 'w', encoding='utf8'), separators=(',', ':')); print(f'{len(tech)} technologies, {len(icons)} more icons, the window skin and fonts')
if __name__ == '__main__': main()

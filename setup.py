"""Prepares the graphics from your own game and mods. Run it once, and again after a game or mod update.
Usage: python setup.py [--game S:/Factorio] [--mods path/to/mods]      finds both by itself when it can
       python setup.py --server user@server [--data /path/to/factorio/data]      also puts the map on your server over SSH"""
import argparse, json, os, re, secrets, shutil, string, subprocess, sys
H = os.path.dirname(os.path.abspath(__file__)); WIN = os.name == 'nt'; HOME = os.path.expanduser('~')
EXE = 'bin/x64/factorio.exe' if WIN else 'bin/x64/factorio'

def games():
    steam = []
    if WIN:
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Valve\Steam') as k: steam.append(winreg.QueryValueEx(k, 'SteamPath')[0])
        except OSError: pass
        for d in (f'{c}:/' for c in string.ascii_uppercase if os.path.exists(f'{c}:/')): yield from (d + 'Factorio', d + 'Games/Factorio', d + 'Program Files/Factorio')
    else: steam += [HOME + '/.steam/steam', HOME + '/.local/share/Steam']; yield HOME + '/factorio'
    for s in steam:
        yield s + '/steamapps/common/Factorio'
        try: text = open(s + '/steamapps/libraryfolders.vdf', encoding='utf8').read()
        except OSError: continue
        for p in re.findall(r'"path"\s+"([^"]+)"', text): yield p.replace('\\\\', '/') + '/steamapps/common/Factorio'

def pick(what, given, options, ok):
    if given:
        if not ok(given): sys.exit(f'No {what} in {given}')
        return given
    p = next((o for o in options if ok(o)), None)
    while not p:
        p = input(f'Where is your {what}? ').strip().strip('"')
        if not ok(p): print('Nothing there.'); p = None
    return p

a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); a.add_argument('--game'); a.add_argument('--mods'); a.add_argument('--server'); a.add_argument('--folder', default='factorio-live-map'); a.add_argument('--data'); o = a.parse_args()
game = pick('Factorio game folder', o.game, games(), lambda p: os.path.exists(os.path.join(p, EXE)) and os.path.exists(os.path.join(p, 'data/base/graphics')))
mods = pick('mods folder', o.mods, [H + '/data/mods', (os.environ.get('APPDATA', '') + '/Factorio/mods') if WIN else HOME + '/.factorio/mods', game + '/mods'], os.path.isdir)
print('Game:', game); print('Mods:', mods)
R = os.path.join(H, 'cache', 'dump').replace('\\', '/'); shutil.rmtree(R, ignore_errors=True); os.makedirs(R)
shutil.copytree(mods, R + '/mods')     # the game may rewrite its mod list, so it gets a copy
open(R + '/config.ini', 'w').write(f'[path]\nread-data={os.path.abspath(game)}/data\nwrite-data={R}\n'.replace('\\', '/'))
print('Reading the game and its mods...', flush=True)
subprocess.run([os.path.join(game, EXE), '--config', R + '/config.ini', '--mod-directory', R + '/mods', '--dump-data'], check=True, stdout=subprocess.DEVNULL)
subprocess.run([os.path.join(game, EXE), '--config', R + '/config.ini', '--mod-directory', R + '/mods', '--dump-prototype-locale'], check=True, stdout=subprocess.DEVNULL)     # names, as the game shows them
print('Preparing graphics, about a minute...', flush=True)
subprocess.run([sys.executable, H + '/tools/build_sprites.py', '--game', game, '--mods', R + '/mods', '--dump', R + '/script-output/data-raw-dump.json', '--out', H + '/cache/sprites'], check=True)
subprocess.run([sys.executable, H + '/tools/build_gui.py', '--game', game, '--mods', R + '/mods', '--dump', R + '/script-output', '--out', H + '/cache/sprites'], check=True)
shutil.rmtree(R, ignore_errors=True)
c = H + '/config.json'
if not os.path.exists(c): json.dump({'rcon_host': '127.0.0.1', 'rcon_port': 27015, 'rcon_password': secrets.token_hex(12), 'web_host': '127.0.0.1', 'web_port': 8090}, open(c, 'w'), indent=2)
print('Done. The graphics are in cache/sprites.')
server = o.server
if not server and sys.stdin.isatty():
    try: server = input('\nPut the map on a server over SSH? Type user@server, or just press Enter to skip: ').strip()
    except EOFError: pass
if server: sys.path.insert(0, H + '/tools'); from send import send; send(server, o.folder, o.data)

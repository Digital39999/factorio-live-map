"""Puts the live map script into a Factorio save, so players install nothing. Stop the server first.
Usage: python tools/patch_save.py save.zip      or a saves folder, which takes the newest save
Keeps the original next to it as save.zip.before-livemap"""
import glob, os, shutil, sys, zipfile
HOOK = '\n-- live map\nrequire("event_handler").add_lib(require("livemap"))\n'
def patch(save):
    if os.path.isdir(save):
        found = sorted(glob.glob(os.path.join(save, '*.zip')), key=os.path.getmtime)
        if not found: sys.exit(f'No saves in {save}')
        save = found[-1]
    here = os.path.dirname(os.path.abspath(__file__))
    lua = open(os.path.join(here, '..', 'game', 'livemap.lua'), 'rb').read()
    with zipfile.ZipFile(save) as z: items = [(i.filename, z.read(i)) for i in z.infolist()]
    ctl = [n for n, _ in items if n.count('/') == 1 and n.endswith('/control.lua')]
    if len(ctl) != 1: sys.exit(f'Expected one control.lua in the save, found {ctl}')
    src = dict(items)[ctl[0]]
    if b'event_handler' not in src and b'__base__/script/freeplay/control.lua' not in src:
        sys.exit('This save uses a custom scenario script; it needs to be hooked up by hand.')
    # Chartorio, another live map, takes the same game events: its part goes, the scenario above it stays
    cut = src.find(b'-- Everything below this line is Chartorio')
    if cut >= 0:
        src = src[:src.rfind(b'\n-- ===', 0, cut)].rstrip() + b'\n'; print('Removed the Chartorio script from the save.')
    root, backup, st = ctl[0].split('/')[0], save + '.before-livemap', os.stat(save)
    if not os.path.exists(backup): shutil.copy2(save, backup)
    tmp = save + '.tmp'
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as z:
        for n, d in items:
            if n == f'{root}/livemap.lua': continue
            z.writestr(n, d if n != ctl[0] else src if b'require("livemap")' in src else src + HOOK.encode())
        z.writestr(f'{root}/livemap.lua', lua)
    shutil.copymode(save, tmp)
    if hasattr(os, 'chown'): os.chown(tmp, st.st_uid, st.st_gid)     # stays readable for the server's user
    os.replace(tmp, save)
    print('Patched', os.path.basename(save), '- original kept as', os.path.basename(backup))
if __name__ == '__main__':
    if len(sys.argv) != 2: sys.exit(__doc__)
    patch(sys.argv[1])

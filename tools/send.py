"""Puts the map on your server over SSH: the compose file, the graphics, and if you want the script in your save.
Usage: python tools/send.py user@server [--folder factorio-live-map] [--data /path/to/factorio/data] [--yes]
Run it again after a game or mod update, it then only renews the graphics."""
import argparse, os, shlex, subprocess, sys, tarfile
H = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def send(server, folder='factorio-live-map', data=None, yes=False):
    if server.startswith('-'): sys.exit('That is not a server.')
    if not os.path.exists(H + '/cache/sprites/sprites.json'): sys.exit('No graphics yet. Run setup first.')
    q = shlex.quote(folder.removeprefix('~/')); run = lambda cmd, **k: subprocess.run(['ssh', *k.pop('opt', []), server, cmd], **k)
    r = run(f'mkdir -p {q}/cache && cd {q} && if [ -e docker-compose.yml ]; then echo old; else echo new; fi', stdout=subprocess.PIPE, text=True)
    if r.returncode: sys.exit('Could not reach the server over SSH.')
    new = r.stdout.split()[-1:] == ['new']
    print('Copying the graphics...', flush=True)
    # unpacked next to the old ones and swapped at the end, so a broken connection leaves the map as it was
    p = subprocess.Popen(['ssh', server, f'cd {q} && rm -rf cache/sprites.new && mkdir cache/sprites.new && tar xf - -C cache/sprites.new && test -s cache/sprites.new/sprites.json && rm -rf cache/sprites.old && {{ [ ! -d cache/sprites ] || mv cache/sprites cache/sprites.old; }} && mv cache/sprites.new cache/sprites && rm -rf cache/sprites.old'], stdin=subprocess.PIPE)
    try:
        with tarfile.open(fileobj=p.stdin, mode='w|') as t: t.add(H + '/cache/sprites', '.')
        p.stdin.close()
    except OSError: pass
    if p.wait(): sys.exit('Copying the graphics failed. Nothing was changed.')
    if new:
        if run(f'cat > {q}/docker-compose.yml', input=open(H + '/docker-compose.yml', 'rb').read().replace(b'\r\n', b'\n')).returncode: sys.exit('Copying docker-compose.yml failed.')
        if data and run(f'cat >> {q}/.env', input=f'FACTORIO_DATA={data}\n'.encode()).returncode: sys.exit('Writing .env failed.')
    steps = ['docker compose stop factorio', 'docker compose run --rm patch', 'docker compose up -d'] if new else ['docker compose up -d --no-deps map', 'docker compose restart map']
    print(('\nThe files are on the server.' if new else '\nThe new graphics are on the server.') + f' What is left, in {folder}:\n  ' + '\n  '.join(steps))
    if not yes and sys.stdin.isatty():
        try: yes = input('Do that now?' + (' Factorio stops for a moment.' if new else ' Factorio keeps running.') + ' [y/N] ').strip().lower() in ('y', 'yes')
        except EOFError: pass
    if yes:
        if run(f'cd {q} && ' + ' && '.join(steps)).returncode: sys.exit('That did not work, see above.')
        print(f'\nDone. Open http://{server.split("@")[-1]}:8090')
if __name__ == '__main__':
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument('server'); a.add_argument('--folder', default='factorio-live-map'); a.add_argument('--data'); a.add_argument('--yes', action='store_true')
    o = a.parse_args(); send(o.server, o.folder, o.data, o.yes)

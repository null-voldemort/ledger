import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BUILD = ROOT / 'build'
STAGE = BUILD / 'stage'
OUTPUT = BUILD / 'ledger-cpanel.zip'

# vite is only used in dev mode. server.ts imports it at the top level, which
# would leave a hard require('vite') in the bundle and crash on any server that
# has no node_modules (cPanel -> 503). This plugin swaps the import for a stub
# that only loads vite when createServer() is actually called.
BUNDLE = """
const lazyVite = {
  name: 'lazy-vite',
  setup(build) {
    build.onResolve({ filter: /^vite$/ }, (args) =>
      args.namespace === 'lazy-vite'
        ? { path: 'vite', external: true }
        : { path: 'vite', namespace: 'lazy-vite' });
    build.onLoad({ filter: /.*/, namespace: 'lazy-vite' }, () => ({
      contents: "export const createServer = (...a) => require('vite').createServer(...a);",
      loader: 'js',
    }));
  },
};
require('esbuild').build({
  entryPoints: ['server.ts'],
  outfile: 'build/stage/app.cjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['vite'],
  plugins: [lazyVite],
  supported: { 'dynamic-import': false },
  define: { 'import.meta.url': '__metaUrl' },
  banner: { js: "const __metaUrl = require('url').pathToFileURL(__filename).href;" },
  logLevel: 'warning',
}).catch(() => process.exit(1));
"""


def run(title, command):
    print(f'\n> {title}', flush=True)
    if subprocess.run(command, cwd=ROOT).returncode != 0:
        sys.exit(f'\nBuild failed at: {title}')


def verify(stage):
    """Run the built app from a clean folder (no node_modules anywhere above it)."""
    app = (stage / 'app.cjs').read_text(encoding='utf-8', errors='ignore')
    if re.search(r'^var \w+ = require\("vite"\)', app, re.M):
        sys.exit('\nBuild failed: app.cjs still loads vite at startup.')

    print('\n> Smoke test (clean folder, no node_modules)', flush=True)
    work = Path(tempfile.mkdtemp(prefix='ledger-check-'))
    try:
        shutil.copytree(stage, work / 'app')
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        env = dict(os.environ, PORT=str(port), PACE_DATA_DIR=str(work / 'data'), NODE_ENV='production')
        proc = subprocess.Popen([shutil.which('node'), 'app.cjs'], cwd=work / 'app', env=env,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        status = None
        try:
            for _ in range(40):
                if proc.poll() is not None:
                    break
                try:
                    status = urllib.request.urlopen(f'http://127.0.0.1:{port}/', timeout=2).status
                    break
                except Exception:
                    time.sleep(0.25)
        finally:
            if proc.poll() is None:
                proc.terminate()
            try:
                out = proc.communicate(timeout=5)[0]
            except subprocess.TimeoutExpired:
                proc.kill()
                out = proc.communicate()[0]
        if status != 200:
            sys.exit(f'\nBuild failed: the built app did not start (HTTP {status}).\n{out}')
        print('  OK: app started and served the site.')
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main():
    node = shutil.which('node')
    npm = shutil.which('npm')
    if not node or not npm:
        sys.exit('Node.js 22.13 or newer is required.')

    needed = ('vite', 'esbuild', 'xlsx', 'express')
    if any(not (ROOT / 'node_modules' / name).exists() for name in needed):
        run('Installing packages', [npm, 'install', '--include=dev'])

    shutil.rmtree(STAGE, ignore_errors=True)
    STAGE.mkdir(parents=True)

    run('Building the website', [node, 'node_modules/vite/bin/vite.js', 'build'])
    run('Bundling the server', [node, '-e', BUNDLE])

    shutil.copytree(ROOT / 'dist', STAGE / 'dist')
    (STAGE / 'src' / 'logo').mkdir(parents=True)
    shutil.copy2(ROOT / 'src' / 'logo' / 'logo-statement.png', STAGE / 'src' / 'logo')
    (STAGE / 'tmp').mkdir()
    (STAGE / 'tmp' / 'restart.txt').write_text('restart\n')
    package = {
        'name': 'pace-it-ledger',
        'private': True,
        'engines': {'node': '>=22.13'},
        'scripts': {'start': 'node app.cjs'},
    }
    (STAGE / 'package.json').write_text(json.dumps(package, indent=2) + '\n')

    verify(STAGE)

    OUTPUT.unlink(missing_ok=True)
    with zipfile.ZipFile(OUTPUT, 'w', zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(STAGE.rglob('*')):
            if path.is_file():
                archive.write(path, path.relative_to(STAGE).as_posix())
    shutil.rmtree(STAGE)

    print(f'\nReady to upload: {OUTPUT} ({OUTPUT.stat().st_size / 1048576:.2f} MB)')


if __name__ == '__main__':
    main()

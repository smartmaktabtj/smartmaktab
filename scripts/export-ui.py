#!/usr/bin/env python3
"""Export the tracked browser interface for design handoff, never the whole repo."""
import argparse
import hashlib
import json
import subprocess
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB_DIRS = {'admin', 'cabinets', 'shared', 'startup', 'kitobkhona', 'vendor'}
ROOT_FILES = {'index.html', 'manifest.webmanifest', 'sw.js', 'icon.svg',
              'pwa-192.png', 'pwa-512.png', '.nojekyll', 'package.json',
              'package-lock.json', 'COPYRIGHT.md'}
BUILD_FILES = {'scripts/build_startup.py', 'scripts/build_clickable_files.py',
               'scripts/build_role_profiles.py', 'scripts/bundle-inline.cjs'}


def export_ui(destination):
    names = subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT).decode().split('\0')
    selected = []
    for name in sorted(filter(None, names)):
        parts = Path(name).parts
        if not (parts[0] in WEB_DIRS or name in ROOT_FILES or name in BUILD_FILES):
            continue
        if any(part in {'node_modules', '__pycache__', '.git'} or part.startswith('.env') for part in parts):
            continue
        if Path(name).suffix.lower() in {'.key', '.pem', '.pfx', '.p12', '.jks', '.keystore', '.pyc'}:
            continue
        path = ROOT / name
        if path.is_symlink() or not path.is_file():
            raise ValueError(f'Expected regular tracked file: {name}')
        selected.append(name)
    # Fail rather than quietly deliver only part of the requested HTML/CSS.
    omitted = [name for name in names if name.endswith(('.html', '.css')) and name not in selected and not name.startswith('docs/design-v5/reference/')]
    if omitted:
        raise ValueError(f'Unclassified HTML/CSS: {omitted}')
    files = []
    destination = Path(destination).resolve()
    if destination == ROOT or ROOT in destination.parents and destination.relative_to(ROOT).as_posix() in selected:
        raise ValueError('Do not overwrite a source file')
    destination.parent.mkdir(parents=True, exist_ok=True)
    prefix = 'SmartMaktab-UI/'
    with zipfile.ZipFile(destination, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name in selected:
            data = (ROOT / name).read_bytes()
            archive.writestr(prefix + name, data)
            files.append({'path': name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()})
        archive.writestr(prefix + 'INTERFACE-README-RU.md', (ROOT / 'docs/ui-handoff.md').read_bytes())
        manifest = {
            'source_commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT).decode().strip(),
            'working_tree_modified': bool(subprocess.check_output(['git', 'status', '--porcelain', '--untracked-files=no'], cwd=ROOT)),
            'scope': 'Browser UI source and generated pages; no server data or native builds',
            'html_files': sum(name.endswith('.html') for name in selected),
            'css_files': sum(name.endswith('.css') for name in selected),
            'files': files,
        }
        archive.writestr(prefix + 'UI-MANIFEST.json', json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    with zipfile.ZipFile(destination) as archive:
        assert archive.testzip() is None
    print(json.dumps({'path': str(destination), 'bytes': destination.stat().st_size,
                      'files': len(files) + 2, 'html': manifest['html_files'], 'css': manifest['css_files'],
                      'sha256': hashlib.sha256(destination.read_bytes()).hexdigest()}, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', nargs='?', default='deliverables/SmartMaktab-UI-2026-12-07.zip')
    export_ui(parser.parse_args().destination)

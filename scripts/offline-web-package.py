#!/usr/bin/env python3
"""Build/inspect an UNTRUSTED prototype web package; not an installer or signature verifier."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
ROOT_FILES = {'index.html', 'icon.svg', 'manifest.webmanifest', 'pwa-192.png', 'pwa-512.png', 'sw.js'}
DIRS = {'startup', 'shared', 'cabinets', 'vendor', 'kitobkhona'}
EXTS = {'.html', '.mjs', '.js', '.css', '.json', '.webmanifest', '.svg', '.png', '.jpg', '.jpeg', '.ico', '.ttf', '.pfb', '.mp3', '.ogg', '.txt'}
SEMVER = re.compile(r'^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$')
REVISION = re.compile(r'^[0-9a-f]{40}$')
MAX_FILE = 30 * 1024 * 1024
MAX_TOTAL = 150 * 1024 * 1024
MAX_COUNT = 3000


def valid_path(name):
    if not isinstance(name, str) or not name or '\\' in name or ':' in name or '\x00' in name:
        return False
    path = PurePosixPath(name)
    if path.is_absolute() or any(part in ('.', '..') for part in name.split('/')) or str(path) != name:
        return False
    return name in ROOT_FILES or (len(path.parts) > 1 and path.parts[0] in DIRS and path.suffix.lower() in EXTS and not any(p.startswith('.') for p in path.parts))


def hash_bytes(data):
    return hashlib.sha256(data).hexdigest()


def default_build_number():
    ts = int(subprocess.check_output(['git', 'log', '-1', '--format=%ct', 'HEAD'], cwd=ROOT, text=True).strip())
    if ts < 0 or ts > 900_000_000_000:
        raise ValueError('Invalid commit timestamp for build sequence')
    return ts * 10000


def build(output, version, build_number=None):
    if not SEMVER.fullmatch(version):
        raise ValueError('Version must be X.Y.Z')
    if build_number is None:
        build_number = default_build_number()
    if type(build_number) is not int or build_number < 0 or build_number > 9007199254740991:
        raise ValueError('Build number must be a safe non-negative integer')
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    paths = sorted(ROOT_FILES | DIRS)
    if subprocess.run(['git', 'diff', '--quiet', 'HEAD', '--', *paths], cwd=ROOT).returncode != 0:
        raise ValueError('Web assets have uncommitted changes; commit before building a versioned package')
    tracked = subprocess.check_output(['git', 'ls-files', '-z', '--', *paths], cwd=ROOT).split(b'\0')
    names = sorted(p.decode('utf-8') for p in tracked if p and valid_path(p.decode('utf-8')))
    if 'index.html' not in names or len(names) > MAX_COUNT:
        raise ValueError('Missing entry page or too many files')
    entries, total = [], 0
    for name in names:
        path = ROOT / name
        if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(ROOT):
            raise ValueError(f'Unsafe or missing asset: {name}')
        data = path.read_bytes()
        total += len(data)
        if len(data) > MAX_FILE or total > MAX_TOTAL:
            raise ValueError('Package size limit exceeded')
        entries.append((name, data))
    manifest = {'format': 'smartmaktab-web-prototype-v1', 'version': version, 'build': build_number, 'revision': revision,
                'files': [{'path': name, 'size': len(data), 'sha256': hash_bytes(data)} for name, data in entries]}
    output = Path(output).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    temp = output.with_name(output.name + '.part')
    try:
        with zipfile.ZipFile(temp, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            def put(name, data):
                info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_DEFLATED
                info.external_attr = 0o100644 << 16
                z.writestr(info, data)
            put('manifest.json', (json.dumps(manifest, ensure_ascii=True, sort_keys=True, separators=(',', ':')) + '\n').encode())
            for name, data in entries:
                put('web/' + name, data)
        verify(temp)
        os.replace(temp, output)
    finally:
        temp.unlink(missing_ok=True)
    return manifest


def verify(path):
    with zipfile.ZipFile(path) as z:
        infos = z.infolist()
        names = [info.filename for info in infos]
        if len(names) != len(set(names)) or len(names) > MAX_COUNT + 1 or names.count('manifest.json') != 1:
            raise ValueError('Duplicate or excessive entries')
        info = z.getinfo('manifest.json')
        if info.file_size > 1024 * 1024:
            raise ValueError('Manifest too large')
        manifest = json.loads(z.read(info))
        if not isinstance(manifest, dict) or manifest.get('format') != 'smartmaktab-web-prototype-v1' or not SEMVER.fullmatch(str(manifest.get('version', ''))) or not REVISION.fullmatch(str(manifest.get('revision', ''))):
            raise ValueError('Invalid manifest metadata')
        build_num = manifest.get('build', 0)
        if type(build_num) is not int or build_num < 0 or build_num > 9007199254740991:
            raise ValueError('Invalid manifest build sequence')
        files = manifest.get('files')
        if not isinstance(files, list) or not files or len(files) > MAX_COUNT:
            raise ValueError('Invalid file list')
        seen, total = set(), 0
        for entry in files:
            if not isinstance(entry, dict):
                raise ValueError('Invalid file entry')
            name, size, digest = entry.get('path'), entry.get('size'), entry.get('sha256')
            if not valid_path(name) or name in seen or type(size) is not int or size < 0 or size > MAX_FILE or not isinstance(digest, str) or not re.fullmatch(r'[0-9a-f]{64}', digest):
                raise ValueError('Invalid asset metadata')
            seen.add(name)
            total += size
            if total > MAX_TOTAL:
                raise ValueError('Package size limit exceeded')
            info = z.getinfo('web/' + name)
            if info.is_dir() or info.file_size != size or (info.external_attr >> 16) & 0o170000 == 0o120000:
                raise ValueError('Invalid asset size or type')
            if hash_bytes(z.read(info)) != digest:
                raise ValueError('Asset hash mismatch')
        if 'index.html' not in seen or set(names) != {'manifest.json', *('web/' + name for name in seen)}:
            raise ValueError('Missing or unexpected asset')
        return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    create = sub.add_parser('build')
    create.add_argument('--version', required=True)
    create.add_argument('--output', required=True)
    create.add_argument('--build', type=int, default=None)
    check = sub.add_parser('verify')
    check.add_argument('package')
    args = parser.parse_args()
    try:
        manifest = build(args.output, args.version, args.build) if args.command == 'build' else verify(args.package)
        print(f"Prototype integrity OK: {manifest['version']}, {len(manifest['files'])} files. NOT SIGNED OR TRUSTED.")
    except (ValueError, OSError, KeyError, zipfile.BadZipFile, subprocess.SubprocessError, UnicodeError) as exc:
        print(f'Package error: {exc}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())

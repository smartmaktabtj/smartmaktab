"""Stage verified offline web assets and release metadata for Android (live-first with offline fallback)."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
assets_dir = (root / 'native/android/app/src/main/assets').resolve()
web_dir = (assets_dir / 'web').resolve()
allowed = {assets_dir, web_dir}
if len(sys.argv) != 2 or Path(sys.argv[1]).resolve() not in allowed:
    raise SystemExit('Pass native/android/app/src/main/assets as destination.')

ROOT_FILES = {'index.html', 'icon.svg', 'manifest.webmanifest', 'pwa-192.png', 'pwa-512.png', 'sw.js'}
DIRS = {'startup', 'shared', 'cabinets', 'vendor', 'kitobkhona'}
EXTS = {
    '.html', '.mjs', '.js', '.css', '.json', '.webmanifest', '.svg',
    '.png', '.jpg', '.jpeg', '.ico', '.ttf', '.pfb', '.mp3', '.ogg', '.txt',
}
MAX_FILE = 30 * 1024 * 1024
MAX_TOTAL = 150 * 1024 * 1024
MAX_COUNT = 3000


def valid_path(name: str) -> bool:
    if not isinstance(name, str) or not name or '\\' in name or ':' in name or '\x00' in name:
        return False
    p = PurePosixPath(name)
    if p.is_absolute() or any(part in ('.', '..') for part in name.split('/')) or str(p) != name:
        return False
    return name in ROOT_FILES or (
        len(p.parts) > 1
        and p.parts[0] in DIRS
        and p.suffix.lower() in EXTS
        and not any(part.startswith('.') for part in p.parts)
    )


shutil.rmtree(web_dir, ignore_errors=True)
assets_dir.mkdir(parents=True, exist_ok=True)
web_dir.mkdir(parents=True, exist_ok=True)

repo = os.environ.get('GITHUB_REPOSITORY', 'smartmaktabtj/smartmaktab')
if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}', repo) or repo.endswith(('/.', '/..')):
    raise SystemExit('Invalid GitHub repository for Windows downloads.')
(assets_dir / 'windows-release-repository.txt').write_text(repo + '\n', encoding='ascii', newline='\n')

paths = sorted(ROOT_FILES | DIRS)
tracked = subprocess.check_output(['git', 'ls-files', '-z', '--', *paths], cwd=root).split(b'\0')
names = sorted(p.decode('utf-8') for p in tracked if p and valid_path(p.decode('utf-8')))
if 'index.html' not in names or len(names) > MAX_COUNT:
    raise SystemExit('Missing entry page or too many staged web files.')

files_meta = {}
total = 0
for name in names:
    src = root / name
    if src.is_symlink() or not src.is_file() or not src.resolve().is_relative_to(root):
        raise SystemExit(f'Unsafe or missing staged web asset: {name}')
    data = src.read_bytes()
    total += len(data)
    if len(data) > MAX_FILE or total > MAX_TOTAL:
        raise SystemExit(f'Staged web asset size limit exceeded: {name}')
    dst = web_dir / name
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_bytes(data)
    files_meta[name] = {
        'size': len(data),
        'sha256': hashlib.sha256(data).hexdigest(),
    }

manifest = {
    'format': 'smartmaktab-android-web-v1',
    'files': files_meta,
}
(assets_dir / 'web-manifest.json').write_text(

    json.dumps(manifest, ensure_ascii=True, sort_keys=True, separators=(',', ':')) + '\n',
    encoding='ascii',
)
print(f'Staged Android offline web bundle ({len(files_meta)} files, {total} bytes) and metadata.')

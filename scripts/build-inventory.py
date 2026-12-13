#!/usr/bin/env python3
"""Build inventory from the real code, not from a document that can go stale.

Reads the builder manifests, the page lists, the storage keys and the network
entry points, and prints one table per question: what a build contains, what is
downloaded later, where records live, and what needs the internet.

    python3 scripts/build-inventory.py            # human table
    python3 scripts/build-inventory.py --json     # machine readable
    python3 scripts/build-inventory.py --check    # exit 1 when the code and the doc disagree
"""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOC = ROOT / 'docs' / 'build-inventory.md'


def read(path):
    return (ROOT / path).read_text(encoding='utf8')


def builder_files():
    """The Electron `files` list: what an EXE actually installs."""
    src = read('native/windows/builder.cjs')
    match = re.search(r"files:\s*\[([^\]]*)\]", src)
    if not match:
        return []
    return re.findall(r"'([^']+)'", match.group(1))


def android_package():
    """The APK has no bundled web assets: it is a shell around the live site."""
    manifest = read('native/android/app/src/main/AndroidManifest.xml')
    activity = read('native/android/app/src/main/java/tj/smartmaktab/app/MainActivity.java')
    assets = (ROOT / 'native/android/app/src/main/assets')
    home = re.search(r'LIVE_HOME=LIVE_ORIGIN\+"(/[^\"]*)"', activity)
    # The staged web copy is a build product, not something committed: reading it here
    # made the inventory change after every local packaging run. `web` is therefore
    # counted only when a real staged build exists, and named as a build product.
    staged = bool(assets.is_dir() and (assets / 'web' / 'index.html').is_file())
    names = []
    if assets.is_dir():
        names = sorted(
            p.name + (' (build product)' if p.name == 'web' and staged else '')
            for p in assets.glob('*')
            if p.name == 'web' and staged
            or p.name in ('web-manifest.json', 'windows-release-repository.txt') and p.is_file()
        )
    return {
        'bundled_web_assets': names,
        'live_home': home.group(1) if home else '',
        'internet_permission': 'android.permission.INTERNET' in manifest,
    }


def page_lists():
    """What a web package can contain, from the packaging script's own allow-list."""
    script = read('scripts/offline-web-package.py')
    root_files = set(re.findall(r"'([^']+)'", re.search(r"ROOT_FILES = \{([^}]*)\}", script).group(1)))
    dirs = sorted(re.findall(r"'([^']+)'", re.search(r"DIRS = \{([^}]*)\}", script).group(1)))
    exts = sorted(re.findall(r"'([^']+)'", re.search(r"EXTS = \{([^}]*)\}", script).group(1)))
    counted = {directory: len(list((ROOT / directory).rglob('*'))) for directory in dirs if (ROOT / directory).is_dir()}
    return {'root_files': sorted(root_files), 'dirs': dirs, 'exts': exts, 'files_on_disk': counted}


def storage_keys():
    """Where records live, from the code that writes them."""
    found = {}
    for name, pattern in (
        ('profile', r"'smartmaktab\.profile\.v1'"),
        ('cloud_session', r"'smartmaktab\.cloud\.session\.v1'"),
        ('workspace', r"'smartmaktab\.demo\.workspace\.v1'"),
        ('ownership_index', r"'smartmaktab\.offline\.ownership\.v1'"),
        ('parked_foreign', r"'smartmaktab\.offline\.foreign\.v1'"),
        ('profile_accounts', r"'smartmaktab\.offline\.profile-accounts\.v1'"),
        ('scope_prefix', r"SCOPED_PREFIX\s*=\s*'([^']+)'"),
        ('books_meta', r"'sm:offline-books-meta-v1'"),
    ):
        hit = None
        for path in ('shared/cabinet-runtime.mjs', 'shared/workspace-page.mjs', 'shared/offline-scope-store.mjs',
                     'shared/offline-device-accounts.mjs', 'shared/book-cache.mjs'):
            src = read(path)
            match = re.search(pattern, src)
            if match:
                hit = {'key': match.group(0).strip("'") if not match.groups() else match.group(1), 'source': path}
                break
        found[name] = hit
    return found


def online_features():
    """Functions that cannot work without the network, from their own code."""
    sources = {
        'supabase auth': ('shared/cloud-workspace-ui.mjs', r'/auth/v1/token'),
        'cloud sync': ('shared/cloud-workspace-ui.mjs', r'rest/v1'),
        'licence check': ('shared/license-guard.mjs', r'get_license_status'),
        'Aliya assistant': ('shared/aliya-gateway.mjs', r'fetch\('),
        'book download': ('shared/book-cache.mjs', r'fetch\('),
    }
    out = {}
    for name, (path, pattern) in sources.items():
        if (ROOT / path).exists():
            out[name] = bool(re.search(pattern, read(path)))
    return out


def inventory():
    return {
        'exe_files': builder_files(),
        'apk': android_package(),
        'web_pages': page_lists(),
        'storage': storage_keys(),
        'online': online_features(),
    }


def render(data):
    lines = ['# Сборка и хранение: инвентаризация по коду', '',
             '_Сгенерировано `python3 scripts/build-inventory.py`. Не редактировать вручную._', '']
    lines += ['## 1. Что устанавливается один раз (EXE)', '',
              'Список из `native/windows/builder.cjs` (`files`). Внутри — только оболочка; веб-программа', 'приходит отдельным подписанным пакетом.', '']
    lines += ['| файл | роль |', '| --- | --- |']
    roles = {
        'main.cjs': 'главный процесс, окно, меню, печать',
        'direct-doc-sync-server.cjs': 'приём документов с телефона по локальной сети',
        'preload.cjs': 'мост в страницу (окно, печать)',
        'offline-import.cjs': 'выбор и проверка пакета обновления',
        'offline-preview.cjs': 'изолированное окно офлайн-версии',
        'offline-protocol.cjs': 'HTTPS-перехват для офлайн-версии',
        'offline-package-selection.cjs': 'указатель на выбранную версию',
        'offline-package-store.cjs': 'хранение пакетов, атомарная запись',
        'offline-package-inspect.cjs': 'полная проверка архива',
        'offline-package-signature.cjs': 'проверка подписи Ed25519',
        'offline-package-resources.cjs': 'выдача файлов из проверенного архива',
        'offline-authorization.cjs': 'сопряжение и разрешение аккаунта',
        'offline-data-transfer.cjs': 'шифрованный файл данных',
        'offline-pairing.cjs': 'сопряжение с телефоном',
        'offline-preload.cjs': 'мост офлайн-режима',
        'offline-trust.cjs': 'закреплённый ключ доверия',
        'release-download.cjs': 'скачивание обновлений и офлайн-пакетов',
        'offline-usb-discovery.cjs': 'поиск USB-устройств и файлов',
        'offline-usb-watch.cjs': 'мониторинг USB-устройств и импорт',
        'icon.png': 'значок',
    }
    for name in data['exe_files']:
        lines.append(f"| `{name}` | {roles.get(name, '—')} |")
    apk = data['apk']
    lines += ['', '## 2. APK', '',
              f"- встроенных веб-файлов: {len(apk['bundled_web_assets'])}"
              + (f" ({', '.join(apk['bundled_web_assets'])})" if apk['bundled_web_assets'] else ' — APK открывает сайт из сети'),
              f"- домашний адрес: `{apk['live_home']}`",
              f"- разрешение INTERNET: {'да' if apk['internet_permission'] else 'нет'}",
              '- офлайн-возможности APK: SQLite `kv_store` (те же ключи, что в браузере) + скачанные книги',
              '', '## 3. Что приходит позже', '',
              '| что | как | где проверяется |', '| --- | --- | --- |',
              '| веб-программа (страницы, модули) | подписанный ZIP с телефона или из сети | `offline-package-inspect.cjs` |',
              '| отдельные материалы (документы, книги) | те же ZIP-пакеты | `offline-package-resources.cjs` |',
              '| данные аккаунта | отдельный шифрованный файл | `offline-data-transfer.cjs` |',
              f"| содержимое веб-пакета | корневые файлы: {', '.join(data['web_pages']['root_files'])} | `scripts/offline-web-package.py` |",
              f"| каталоги в пакете | {', '.join(data['web_pages']['dirs'])} | там же |",
              '', '## 4. Где лежат записи', '', '| что | ключ | код |', '| --- | --- | --- |']
    for name, hit in data['storage'].items():
        if hit:
            lines.append(f"| {name} | `{hit['key']}` | `{hit['source']}` |")
        else:
            lines.append(f'| {name} | — нет в коде | — |')
    lines += ['', 'Новые записи кабинета дополнительно пишутся в scope-хранилище '
              '`smartmaktab.v2.<должность>.<школа>.<аккаунт>.<старый ключ>`; старая копия остаётся для отката.',
              '', '## 5. Что требует интернета', '', '| функция | требует сети |', '| --- | --- |']
    for name, needs in data['online'].items():
        lines.append(f"| {name} | {'да' if needs else 'нет данных'} |")
    lines += ['', 'Всё остальное — кабинет, папки, документы, локальный редактор, скачанные книги — '
              'работает без сети после проверки (см. §5 отчёта в PR).', '']
    return '\n'.join(lines)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--json', action='store_true')
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--write', action='store_true')
    args = parser.parse_args()
    data = inventory()
    if args.json:
        print(json.dumps(data, ensure_ascii=False, indent=2))
        return 0
    text = render(data)
    if args.write:
        DOC.write_text(text + '\n', encoding='utf8')
        print(f'wrote {DOC.relative_to(ROOT)}')
        return 0
    if args.check:
        if not DOC.exists():
            print('docs/build-inventory.md is missing; run with --write', file=sys.stderr)
            return 1
        if DOC.read_text(encoding='utf8').strip() != text.strip():
            print('docs/build-inventory.md is stale; run with --write', file=sys.stderr)
            return 1
        print('build inventory matches the code')
        return 0
    print(text)
    return 0


if __name__ == '__main__':
    sys.exit(main())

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
    home = re.search(r'LIVE_HOME=LIVE_ORIGIN\+"(/[^\"]*)"', activity)
    # The APK bundles nothing on its own: `assets/web`, `web-manifest.json` and
    # `windows-release-repository.txt` are all produced by scripts/stage-native-web.py, are
    # ignored by git and are recreated by packaging and by the tests. Counting them here made
    # this inventory change after any local package run, so what is committed is what counts.
    names = []
    return {
        'bundled_web_assets': names,
        'live_home': home.group(1) if home else '',
        'internet_permission': 'android.permission.INTERNET' in manifest,
    }


def page_lists():
    """The offline package was removed: the app runs from the browser cache (see
    docs/cache-instead-of-offline-package.md), so there is no package allow-list to read."""
    return {'root_files': [], 'dirs': [], 'exts': [], 'files_on_disk': {}}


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
              'Список из `native/windows/builder.cjs` (`files`). Внутри — только оболочка: она открывает', 'веб-программу из сети, а после первого открытия страницы и скрипты берутся из кеша браузера.', '']
    lines += ['| файл | роль |', '| --- | --- |']
    roles = {
        'main.cjs': 'главный процесс, окно, меню, печать',
        'direct-doc-sync-server.cjs': 'приём документов с телефона по локальной сети',
        'preload.cjs': 'мост в страницу (окно, печать)',
        'release-download.cjs': 'скачивание обновлений и офлайн-пакетов',
        'icon.png': 'значок',
    }
    for name in data['exe_files']:
        lines.append(f"| `{name}` | {roles.get(name, '—')} |")
    apk = data['apk']
    lines += ['', '## 2. APK', '',
              # Three answers, not two: a release package stages a whole web copy, while a
              # plain checkout has nothing bundled and opens the live site.
              (f"- встроенных веб-файлов: {len(apk['bundled_web_assets'])} ({', '.join(apk['bundled_web_assets'])})"
               if apk['bundled_web_assets'] else '- встроенных веб-файлов: 0 — APK открывает сайт из сети'),
              f"- домашний адрес: `{apk['live_home']}`",
              f"- разрешение INTERNET: {'да' if apk['internet_permission'] else 'нет'}",
              '- офлайн-возможности APK: SQLite `kv_store` (те же ключи, что в браузере) + скачанные книги',
              '', '## 3. Что приходит позже', '',
              '| что | как | где проверяется |', '| --- | --- | --- |',
              '| веб-программа и её обновления | обычная загрузка из сети; после первого открытия — кеш браузера | `tests/cache-offline.browser.mjs` |',
              '| данные аккаунта на устройстве | локальное хранилище приложения и его scope-записи | `shared/offline-scope-store.mjs` |',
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

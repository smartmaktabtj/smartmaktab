#!/usr/bin/env python3
"""Create a small, user-only design handoff; never modify production pages."""
import argparse
import hashlib
import json
import posixpath
import re
import subprocess
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PREFIX = 'SmartMaktab-User-UI/'
CSP = "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; connect-src 'none'; frame-src 'none'; worker-src 'none'; img-src 'self' data: blob:"
NOTICE = '''# Пользовательский интерфейс SmartMaktab — лёгкий пакет

Только пользовательская часть: вход, регистрация, 24 кабинета, профиль и формы.
Админ-панель, приложение Китобхона, его изображения, аудио, PDF-библиотека и
native-сборки НЕ включены. Это пакет для правки дизайна, не рабочая замена сайта.

Повторяющиеся inline CSS/JS удалены из 24 HTML и подключены из общих исходников.
Из стартовой страницы удалены встроенные копии кабинетов и PDF-движка. Поэтому
архив значительно меньше полного пакета. Общие JS-зависимости сохранены, чтобы
пользовательские формы загружались; некоторые содержат ссылки/вспомогательные
функции книг, но самого Китобхона в архиве нет.

Китобхона и книжные панели скрыты только в ЭТОЙ копии. Монтаж портала заменён
заглушкой. Заголовок CSP запрещает подключения к серверу и встраиваемые фреймы:
это безопасный дизайн-пакет без настоящего входа, регистрации, оплат и синхронизации.
Данные пользователей, пароли, .env и .git не включены. Реальные пароли не вводите.

## Просмотр
Распакуйте, перейдите в папку SmartMaktab-User-UI и запустите:

    python3 -m http.server 8000 --bind 0.0.0.0

Старт: http://localhost:8000/
Пример кабинета без настоящего аккаунта:
http://localhost:8000/cabinets/school/director.html?school=11111111-1111-4111-8111-111111111001&lang=tg
Параметр school здесь вымышленный, только для открытия интерфейса.
На сторонней платформе используйте предоставленный ею preview URL вместо localhost.
Не открывайте по file://: браузер блокирует ES-модули.

## Где править
- shared/cabinets.css — оформление, ПК/телефон.
- shared/workspace-page.mjs — оболочка, профиль, динамические окна.
- cabinets/.../*.html — чистая HTML-разметка кабинетов без больших bundle.
- startup/index.template.html, startup/wizard.js, startup/profiles.js — исходники входа.
- index.html — компактная готовая страница входа для просмотра.
- shared/doc-word-editor.mjs — редактор и его встроенный CSS.
- shared/phase2-panels.mjs — формы учеников, оценок, нагрузки и т.д.
- shared/user-design-only.css и .mjs — ТОЛЬКО настройки просмотра без Китобхона.

Сохраняйте пути, id, name и data-* — они связывают разметку с логикой.
Верните изменённую папку одним ZIP и укажите, какие файлы меняли. Источник и
контрольные суммы находятся в UI-MANIFEST.json. После возврата изменения дизайна
будут перенесены в основной проект; заглушки и запрет сети не надо переносить.
Пакет не поддерживает самостоятельную полную сборку: тяжёлые исключённые части
для этого не включены намеренно. Работающий сайт при создании архива не изменялся.
'''
DESIGN_CSS = '''/* Export-only: no Kitobkhona surfaces. Never import into production. */
.sm-home-left-col,#teacherShelf,.sm-center-books-panel,[data-right-tab="books"],[data-teacher-library],#teacherBookPanel{display:none!important}
@media(min-width:900px){
.sm-workspace-shell .sm-home-split-grid,.sm-app-layout article[data-sm-screen=""] .sm-home-split-grid{grid-template-columns:minmax(0,1fr) minmax(200px,.8fr)!important}
.sm-app-layout article[data-sm-screen=""] .sm-home-center-col{grid-column:1;grid-row:1}
.sm-app-layout article[data-sm-screen=""] .sm-home-right-col{grid-column:2;grid-row:1}
}
'''
DESIGN_JS = '''// Export-only: prefer personal documents over the omitted bookshelf.
const prepare=()=>document.querySelector('[data-right-tab="folders"]')?.click();
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',prepare,{once:true});else prepare();
'''


def export_user_ui(destination):
    registry = json.loads((ROOT / 'shared/cabinet-registry.json').read_text())
    modes = {'school-director': 'cabinets/school/director.mjs',
             'school-teacher': 'cabinets/school/teacher.mjs',
             'school-library-head': 'cabinets/school/library-head.mjs'}
    routes = {row['path']: modes.get(row['id'], 'shared/cabinets.mjs') for row in registry}
    tracked = subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT).decode().split('\0')
    selected = [name for name in tracked if name and (
        Path(name).parts[0] in {'shared', 'cabinets', 'startup'} or
        name in {'index.html', 'icon.svg', 'manifest.webmanifest', 'pwa-192.png', 'pwa-512.png', 'COPYRIGHT.md'})]
    content = {}
    for name in sorted(selected):
        path = ROOT / name
        if path.is_symlink() or not path.is_file():
            raise ValueError(name)
        data = path.read_bytes()
        if name.endswith('.html'):
            text = data.decode()
            for block in ('INLINE', 'HEAD', 'SPLASH'):
                text = re.sub(fr'<!-- SMARTMAKTAB {block} START -->.*?<!-- SMARTMAKTAB {block} END -->', '', text, flags=re.S)
            text = re.sub(r'<template id="(?:sm-portable-pdf|sm-embedded-pages)"[^>]*>.*?</template>', '', text, flags=re.S)
            # Template sources are editable inputs, not executable preview pages.
            if name in routes or name == 'index.html':
                relative = lambda target: posixpath.relpath(target, posixpath.dirname(name) or '.')
                extra = f'<meta http-equiv="Content-Security-Policy" content="{CSP}">'
                extra += f'<link rel="stylesheet" href="{relative("shared/user-design-only.css")}">'
                if name in routes:
                    extra += f'<link rel="stylesheet" href="{relative("shared/cabinets.css")}">'
                    extra += f'<link rel="stylesheet" href="{relative("shared/design-v5.css")}">'
                    extra += f'<script type="module" src="{relative(routes[name])}"></script>'
                extra += f'<script type="module" src="{relative("shared/user-design-only.mjs")}"></script>'
                text = text.replace('<head>', '<head>' + extra, 1)
            data = text.encode()
        if name in {'shared/portable-pdf.mjs', 'shared/pilot-certificate.mjs'}:
            data = data.replace(b"from 'fflate'", b"from './fflate-browser.mjs'")
        content[name] = data
    # Keep the tiny compression dependency, not the multi-megabyte PDF engine.
    content['shared/fflate-browser.mjs'] = (ROOT / 'node_modules/fflate/esm/browser.js').read_bytes()
    content['shared/fflate-LICENSE.txt'] = (ROOT / 'node_modules/fflate/LICENSE').read_bytes()
    content['shared/kitobkhona-feed-hub.mjs'] = b'// Export-only no-library stub.\nexport function mountKitobkhonaHub() {}\nexport function openKitobkhonaNewsModal() {}\n'
    content['shared/user-design-only.css'] = (DESIGN_CSS + '\n@media(min-width:961px){.sm-app-layout article[data-sm-screen=""] .sm-home-split-grid{display:flex!important}.sm-app-layout #smHomeRightCol{width:100%;max-width:800px;margin:auto}}').encode()
    content['shared/user-design-only.mjs'] = DESIGN_JS.encode()
    content['README-RU.md'] = NOTICE.encode()
    manifest = {
        'source_commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT).decode().strip(),
        'scope': 'User-only lightweight design copy; excludes admin/kitobkhona/vendor; server connections disabled',
        'transformations': ['Deduplicated inline cabinet assets', 'Removed startup embedded routes and PDF payload',
                            'No-library preview styles and stub', 'CSP blocks server connections'],
        'files': [{'path': name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()} for name, data in sorted(content.items())],
    }
    content['UI-MANIFEST.json'] = (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode()
    assert not any(name.startswith(('admin/', 'kitobkhona/', 'vendor/')) for name in content)
    destination = Path(destination).resolve()
    if destination.is_relative_to(ROOT) and destination.relative_to(ROOT).as_posix() in tracked:
        raise ValueError('Do not overwrite source files')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(destination, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name, data in sorted(content.items()):
            archive.writestr(PREFIX + name, data)
    with zipfile.ZipFile(destination) as archive:
        assert archive.testzip() is None
    result = {'path': str(destination), 'bytes': destination.stat().st_size, 'files': len(content),
              'sha256': hashlib.sha256(destination.read_bytes()).hexdigest(),
              'md5': hashlib.md5(destination.read_bytes()).hexdigest()}
    print(json.dumps(result))
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', nargs='?', default='deliverables/SmartMaktab-User-UI-light.zip')
    export_user_ui(parser.parse_args().destination)

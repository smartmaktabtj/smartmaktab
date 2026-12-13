# Сборка и хранение: инвентаризация по коду

_Сгенерировано `python3 scripts/build-inventory.py`. Не редактировать вручную._

## 1. Что устанавливается один раз (EXE)

Список из `native/windows/builder.cjs` (`files`). Внутри — только оболочка; веб-программа
приходит отдельным подписанным пакетом.

| файл | роль |
| --- | --- |
| `main.cjs` | главный процесс, окно, меню, печать |
| `preload.cjs` | мост в страницу (окно, печать) |
| `icon.png` | значок |
| `release-download.cjs` | скачивание обновлений и офлайн-пакетов |
| `offline-import.cjs` | выбор и проверка пакета обновления |
| `offline-preview.cjs` | изолированное окно офлайн-версии |
| `offline-protocol.cjs` | HTTPS-перехват для офлайн-версии |
| `offline-package-selection.cjs` | указатель на выбранную версию |
| `offline-package-resources.cjs` | выдача файлов из проверенного архива |
| `offline-trust.cjs` | закреплённый ключ доверия |
| `offline-package-store.cjs` | хранение пакетов, атомарная запись |
| `offline-package-inspect.cjs` | полная проверка архива |
| `offline-package-signature.cjs` | проверка подписи Ed25519 |
| `offline-authorization.cjs` | сопряжение и разрешение аккаунта |
| `offline-data-transfer.cjs` | шифрованный файл данных |
| `offline-pairing.cjs` | сопряжение с телефоном |
| `offline-preload.cjs` | мост офлайн-режима |
| `offline-usb-discovery.cjs` | поиск USB-устройств и файлов |
| `offline-usb-watch.cjs` | мониторинг USB-устройств и импорт |
| `direct-doc-sync-server.cjs` | приём документов с телефона по локальной сети |

## 2. APK

- встроенных веб-файлов: 0 — APK открывает сайт из сети
- домашний адрес: `/smartmaktab/`
- разрешение INTERNET: да
- офлайн-возможности APK: SQLite `kv_store` (те же ключи, что в браузере) + скачанные книги

## 3. Что приходит позже

| что | как | где проверяется |
| --- | --- | --- |
| веб-программа (страницы, модули) | подписанный ZIP с телефона или из сети | `offline-package-inspect.cjs` |
| отдельные материалы (документы, книги) | те же ZIP-пакеты | `offline-package-resources.cjs` |
| данные аккаунта | отдельный шифрованный файл | `offline-data-transfer.cjs` |
| содержимое веб-пакета | корневые файлы: icon.svg, index.html, manifest.webmanifest, pwa-192.png, pwa-512.png, sw.js | `scripts/offline-web-package.py` |
| каталоги в пакете | cabinets, kitobkhona, shared, startup, vendor | там же |

## 4. Где лежат записи

| что | ключ | код |
| --- | --- | --- |
| profile | `smartmaktab.profile.v1` | `shared/cabinet-runtime.mjs` |
| cloud_session | `smartmaktab.cloud.session.v1` | `shared/cabinet-runtime.mjs` |
| workspace | `smartmaktab.demo.workspace.v1` | `shared/cabinet-runtime.mjs` |
| ownership_index | `smartmaktab.offline.ownership.v1` | `shared/workspace-page.mjs` |
| parked_foreign | `smartmaktab.offline.foreign.v1` | `shared/offline-device-accounts.mjs` |
| profile_accounts | `smartmaktab.offline.profile-accounts.v1` | `shared/workspace-page.mjs` |
| scope_prefix | `smartmaktab.v2.` | `shared/offline-scope-store.mjs` |
| books_meta | `sm:offline-books-meta-v1` | `shared/book-cache.mjs` |

Новые записи кабинета дополнительно пишутся в scope-хранилище `smartmaktab.v2.<должность>.<школа>.<аккаунт>.<старый ключ>`; старая копия остаётся для отката.

## 5. Что требует интернета

| функция | требует сети |
| --- | --- |
| supabase auth | нет данных |
| cloud sync | нет данных |
| licence check | нет данных |
| book download | нет данных |

Всё остальное — кабинет, папки, документы, локальный редактор, скачанные книги — работает без сети после проверки (см. §5 отчёта в PR).


# Сборка и хранение: инвентаризация по коду

_Сгенерировано `python3 scripts/build-inventory.py`. Не редактировать вручную._

## 1. Что устанавливается один раз (EXE)

Список из `native/windows/builder.cjs` (`files`). Внутри — только оболочка: она открывает
веб-программу из сети, а после первого открытия страницы и скрипты берутся из кеша браузера.

| файл | роль |
| --- | --- |
| `main.cjs` | главный процесс, окно, меню, печать |
| `preload.cjs` | мост в страницу (окно, печать) |
| `icon.png` | значок |
| `release-download.cjs` | скачивание обновлений и офлайн-пакетов |
| `direct-doc-sync-server.cjs` | приём документов с телефона по локальной сети |

## 2. APK

- встроенных веб-файлов: 0 — APK открывает сайт из сети
- домашний адрес: `/smartmaktab/`
- разрешение INTERNET: да
- офлайн-возможности APK: SQLite `kv_store` (те же ключи, что в браузере) + скачанные книги

## 3. Что приходит позже

| что | как | где проверяется |
| --- | --- | --- |
| веб-программа и её обновления | обычная загрузка из сети; после первого открытия — кеш браузера | `tests/cache-offline.browser.mjs` |
| данные аккаунта на устройстве | локальное хранилище приложения и его scope-записи | `shared/offline-scope-store.mjs` |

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


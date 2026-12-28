# Передача проекта SmartMaktab другому агенту (архив структуры БД)

Дата сборки архива: **2026-12-28**. В архиве только **структура SQL базы SmartMaktab**
(без данных пользователей, без паролей, без секретных ключей) + инструкция.

## 1. Что это за программа

SmartMaktab — цифровая система для школ, районных отделов маориф и раёсатов
Республики Таджикистан. Репозиторий: `github.com/smartmaktabtj/smartmaktab`
(базовый коммит `main` — `56972127a46d1e952f60b948fec946b18331478e`).
Код всего приложения уже лежит в корне этого репозитория — дублировать его
в подпапку не стали (это ещё ~41 МБ). Полный список файлов кода —
в `CODE_INVENTORY.txt` этого архива.

⚠️ Эта папка `agent-handoff/` собрана на рабочей ветке
`arena/efb20be4-smartmaktab`. Чтобы другой агент получил её из ветки `main`,
нужно смержить эту ветку в `main`. ZIP-копия архива лежит рядом:
`agent-handoff-smartmaktab-db-structure.zip`.

## 2. Серверы и сервисы (важно знать перед работой)

| Сервис | Назначение |
|---|---|
| GitHub-репозиторий `smartmaktabtj/smartmaktab` | Код, ветка `main`, GitHub Actions (CI, сборки Android APK/AAB и Windows EXE), GitHub Releases |
| GitHub Pages `smartmaktabtj.github.io` | Продакшен-хостинг статического сайта (PWA) |
| Supabase, проект `waorfkkavzzpbrsvjjln`, регион `ap-southeast-1`, PostgreSQL 17.12 | **Основная база SmartMaktab**: Postgres, Auth, REST API, RPC, Edge Functions, Storage (2 приватных бакета) |
| supabase/config.toml (локально) | Порты локального Supabase: API 54321, БД 54322; Auth: signup выключен, подтверждение email включено, JWT 3600 c; Realtime/Storage/Analytics в локальной конфигурации выключены |
| `python3 scripts/preview.py --port 4180` | Локальный сервер разработки (отдаёт сайт + `/api/aliya/run`) |
| CDN jsDelivr / raw.githubusercontent.com | Книги модуля «Китобхона» из внешних репозиториев |

Отдельного VPS или собственного бэкенд-сервера нет: весь бэкенд — Supabase
(PostgreSQL + SECURITY DEFINER RPC + 5 Edge Functions на TypeScript/Deno:
`register-user`, `admin-users`, `doc-storage`, `verify-payment-receipt`, `offline-pair`).

## 3. Стек приложения (кратко)

- Сайт: чистые HTML/CSS/JavaScript (ES-модули `.mjs`, без фреймворков), PWA (`sw.js`, `manifest.webmanifest`).
- Главный `index.html` (~3 МБ) собирается из `startup/`: `python3 scripts/build_startup.py`.
- Ключевые npm-зависимости: `@supabase/supabase-js` 2.100.1, `pdfjs-dist` 5.4.624, `fflate`, `qrcode-generator`.
  Для тестов: Playwright, esbuild, `@electric-sql/pglite`. Node 24, Python 3.12.
- Windows: Electron (`native/windows/`, `native/admin-windows/`), установщики NSIS.
- Android: Java 17 + Gradle, WebView-обёртка (`native/android/`, `tj.smartmaktab.app`).
- Тесты: `npm test` (unit, `node --test tests/*.test.mjs`) и браузерные тесты Playwright (скрипты `test:*:browser` в `package.json`).

## 4. Что внутри этой папки `agent-handoff/`

```
agent-handoff/
  README_FOR_AGENT.md                  ← этот файл
  LIVE_VERIFICATION_2026-12-28.txt     ← свежая проверка живой базы (счётчики, триггеры, журнал миграций, колонки)
  CODE_INVENTORY.txt                   ← инвентарь кода репозитория (файл, размер) на момент сборки
  MANIFEST_SHA256.txt                  ← контрольные суммы SHA-256 всех файлов архива
  sql-structure/
    01_schemas_extensions.sql          ← схемы public + smartmaktab_private, расширения, последовательности
    02_public_tables.sql               ← 33 таблицы public (типы, NOT NULL, DEFAULT)
    03_private_tables.sql              ← 6 таблиц smartmaktab_private
    04_indexes.sql                     ← 37 индексов вне PK/UNIQUE
    05_constraints.sql                 ← 289 ограничений (PK, UNIQUE, FK, CHECK)
    06_rls.sql                         ← RLS + 37 политик дословно
    07_functions.sql                   ← РЕЕСТР 122 функций (только сигнатуры, НЕ исполняемый дамп!)
    08_triggers_grants.sql             ← триггер audit_developers + гранты (полный список триггеров — файл 11)
    09_storage.sql                     ← 2 приватных бакета Storage
    10_platform_schemas.sql            ← карта служебных схем Supabase (auth/storage/realtime/vault)
    11_triggers_from_migrations.sql    ← все 18 триггеров, извлечены из миграций 2026-12-28
    12_live_only_disable_legacy_local_document_rpcs.sql  ← миграция только из живой базы, применять последней
    README_snapshot_original.md        ← исходный README снимка схемы (важен раздел «Расхождение репозитория и живой базы»)
    migrations/                        ← 38 SQL-файлов истории схемы (здесь тела всех функций)
```

Файлы `01`–`10` — копия снимка схемы от 2026-12-13 из `supabase/schema-snapshot/`
репозитория, проверенная свежим чтением живой базы 2026-12-28
(см. `LIVE_VERIFICATION_2026-12-28.txt`): таблицы 39, колонок 469, ограничений 289,
политик 37, функций 122 (97+25), бакетов 2 приватных — счётчики совпали.

## 5. Как восстановить структуру в НОВОМ проекте Supabase

1. Создать проект Supabase (PostgreSQL 17), регион любой.
2. В SQL Editor / через `supabase db` выполнить по порядку:
   `01` (схемы и расширения: нужны `pgcrypto`, `uuid-ossp`), `02`, `03` (таблицы),
   `05` (ограничения), `04` (индексы), `06` (RLS-политики), `08` (гранты),
   затем тела функций из `migrations/` в хронологическом порядке по имени файла,
   затем `11` (триггеры), затем `12` (live-only миграция — **обязательно последней**).
3. Файл `07_functions.sql` — только реестр сигнатур для справки, его НЕ выполнять.
4. Создать 2 приватных Storage-бакета: `doc-drafts-private`, `doc-templates-private`
   (политики на `storage.objects` не нужны — доступ только через Edge Function `doc-storage`).
5. Настроить Auth по `supabase/config.toml` (signup выключен, email confirmations включены).
6. Задеплоить Edge Functions из `supabase/functions/` (5 шт.). Секреты
   (`SUPABASE_SERVICE_ROLE_KEY` и т. п.) задаются только в настройках проекта Supabase,
   в репозиторий они не попадают никогда.
7. **Данные в архив не входят** (по заданию нужна только структура). Справочники
   (`role_tariffs`, `subscription_plans`, `tajikistan_locations`, каталог `document_*`)
   придётся засеять отдельно; для локальной разработки есть `supabase/dev_fixture.sql`
   (применяется после создания Auth-пользователей).

## 6. Известные особенности и расхождения (прочитать до правок!)

- Таблицы почти read-only для клиента: у роли `authenticated` в `public` только SELECT
  на 27 таблиц и UPDATE на `user_notifications`. Вся запись — через SECURITY DEFINER RPC
  (`save_*`, `submit_*`, `admin_*`, `sync_local_document_*`). Нужны и политика, и грант.
- Схема `smartmaktab_private` клиенту недоступна полностью (нет грантов ни у `anon`,
  ни у `authenticated`) — внутри проверки доступа для RLS-политик `public`.
- Журнал живой базы: **37 миграций**. Последняя — `disable_legacy_local_document_rpcs`
  от 2026-12-20: файлом в репозитории отсутствует, текст — в файле `12_...sql`
  (выключает legacy RPC синхронизации и отзывает EXECUTE на `sync_local_document_resolve`
  и `sync_local_document_delete`).
- В репозитории 38 файлов миграций. Часть применялась в базу вручную мимо журнала,
  13 применённых имён не имеют файлов (список — в `README_snapshot_original.md`).
- Дубликат номера миграции: `20261202000100` встречается дважды
  (`aliya_school_context_and_audit` и `snapshot_author_from_server`) — при `supabase db push`
  это может ломать порядок, переименуйте будущие миграции аккуратно.
- Enum-типов нет: все перечисления — `text` + `CHECK`.
- В `08_triggers_grants.sql` из старого снимка только один триггер; фактически их 18
  (все `audit_*` на `smartmaktab_private.audit_write()` + `sync_school_scope_trg`,
  `subscription_test_payment_verified`, `trg_prune_previous_user_receipt_images`) — см. файл `11`.

## 7. Безопасность

- Публичный publishable-ключ Supabase уже лежит в коде (`shared/cloud-config.mjs`) —
  это нормально, доступ защищён RLS.
- **Нельзя** класть в GitHub: `service_role` ключ, пароль базы, персональные данные
  (ученики, пользователи, чеки оплат). В этом архиве их нет.

## 8. Проверка целостности архива

`MANIFEST_SHA256.txt` — SHA-256 каждого файла архива (кроме самого манифеста).
Проверка: `cd agent-handoff && sha256sum -c MANIFEST_SHA256.txt` (Linux/macOS)
или `Get-FileHash` в PowerShell.

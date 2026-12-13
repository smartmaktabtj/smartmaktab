# Снимок схемы БД SmartMaktab (Supabase)

Полная карта рабочей базы, на которой работает приложение. Снято **только чтением**
(SELECT из `pg_catalog` / `information_schema` через Supabase Management API) 2026-12-13.
Ничего в удалённом проекте не менялось.

Проект: `waorfkkavzzpbrsvjjln` (org `bwvlwhkgxadpocfrezlz`), регион `ap-southeast-1`,
PostgreSQL **17.12.0**, статус `ACTIVE_HEALTHY`.

## Зачем это здесь

Исходники схемы лежат в `supabase/migrations/` (38 файлов) — но они описывают **историю изменений**,
а не текущее состояние. Чтобы понять «а как база выглядит сейчас», агенту приходилось бы
проигрывать все миграции в голове. Этот каталог — плоский снимок: что реально есть в базе.

## Состав

| Файл | Что внутри |
| --- | --- |
| `01_schemas_extensions.sql` | Схемы `public`, `smartmaktab_private`; расширения с версиями; последовательности |
| `02_public_tables.sql` | 33 таблицы схемы `public` — `CREATE TABLE` с типами, NOT NULL и DEFAULT |
| `03_private_tables.sql` | 6 таблиц `smartmaktab_private` |
| `04_indexes.sql` | 37 индексов вне PRIMARY KEY / UNIQUE (в т. ч. частичные и GIN) |
| `05_constraints.sql` | 289 ограничений: PK, UNIQUE, FK (с `ON DELETE`), CHECK |
| `06_rls.sql` | RLS включён на 38 из 39 таблиц + 37 политик дословно |
| `07_functions.sql` | Реестр 122 функций/процедур: аргументы, результат, SECURITY DEFINER, volatile, права |
| `08_triggers_grants.sql` | Единственный триггер + фактические гранты `authenticated` / `service_role` |
| `09_storage.sql` | 2 приватных бакета Storage и лимиты |
| `10_platform_schemas.sql` | Карта служебных схем Supabase (auth, storage, realtime, vault) |

## Счётчики (на дату снимка)

- Схемы с таблицами: `public` — **33**, `smartmaktab_private` — **6**, `auth` — 27,
  `storage` — 10, `realtime` — 2, `vault` — 1, `supabase_migrations` — 1.
- Всего таблиц приложения: **39**. Индексов: 37 (плюс PK/UNIQUE-индексы из 05).
- Ограничений: **289**. RLS-политик: **37**; RLS выключен только у `smartmaktab_private.subscription_admin_audit`
  (доступ закрыт грантами).
- Функций и процедур: **122** (97 в `public`, 25 в `smartmaktab_private`). Все, кроме
  `public.rls_auto_enable()`, созданы миграциями репозитория.
- Триггеров приложения: **1** (`audit_developers`). Остальная запись — через SECURITY DEFINER RPC.
- Enum-типов в схемах приложения **нет** — все перечисления сделаны через `text` + `CHECK`.
- Storage: 2 бакета, оба приватные; политик на `storage.objects` нет — доступ только через edge-функцию `doc-storage`.

## Три вещи, которые важно знать перед правками

1. **Таблицы почти read-only для клиента.** У роли `authenticated` в `public` есть только `SELECT`
   на 27 таблиц и `UPDATE` на `user_notifications`. Вся запись идёт через
   `SECURITY DEFINER` RPC (`save_*`, `submit_*`, `admin_*`, `sync_local_document_*`).
   Поэтому «просто добавить UPDATE-политику» недостаточно — нужен ещё грант.

2. **`smartmaktab_private` недоступна клиенту вообще.** Ни `anon`, ни `authenticated` не имеют
   грантов на эту схему. Внутри — проверки доступа (`is_developer`, `can_read_org`,
   `has_admin_permission`, `summary_allowed`), которые вызываются из RLS-политик `public`.

3. **Тела функций здесь не продублированы.** Они уже в `supabase/migrations/*.sql`
   (`create or replace function ...`), суммарно ~303 КБ. В `07_functions.sql` — только реестр
   сигнатур, чтобы понимать, что вообще есть и с какими правами.

## Расхождение репозитория и живой базы (важно)

Журнал `supabase_migrations.schema_migrations` содержит **36** применённых миграций, в репозитории — **38** файлов.
Это не ошибка снимка, а реальное расхождение — фиксирую как есть:

- **Применено в базе, но файла с таким именем в репозитории нет (13):**
  `account_verification_territories_subscriptions`, `allow_subscription_test_lock_select`,
  `fix_admin_upsert_organization_parent_kind`, `fix_aliya_school_context_fullname`,
  `fix_grants_and_content_revisions`, `fix_verification_and_payment_review_rpc`,
  `personal_subscription_expiry_and_access_guards`, `public_registration_bootstrap_rpc`,
  `service_role_registration_rpcs`, `stage3_document_library_editor_storage`,
  `stage3_fix_admin_review_payment_audit`, `stage3_fix_authority_tier_and_ctx`,
  `stage3_fix_students_active_filter`.
  Часть из них — переименованные версии файлов репозитория (`phase2_registries_…` ↔
  `account_verification_territories_subscriptions`, `stage3_document_library_editor_storage` ↔
  `document_library_editor_storage`, `public_bootstrap_rpc` ↔ `public_registration_bootstrap_rpc`
  и т. п.), часть — фиксы, применённые в базу напрямую.

- **Файлы репозитория, которых нет в журнале (15):** в том числе весь локальный слой документов —
  `local_document_sync`, `local_document_sync_access_guards`, `document_sync_preserve_conflicts`,
  `guard_document_conflict_resolution`, `guard_document_deletion`,
  `local_document_conflict_titles_and_compat`, `offline_pair_request_replay_guard`,
  `personal_subscription_admin_controls`, `personal_subscription_access_guards`,
  `subscription_test_lock_read_grant`, `account_verification`,
  `document_library_editor_storage`, `fix_grants_seed_and_content`,
  `public_bootstrap_rpc`, `snapshot_author_from_server`.

  **но** объекты этих миграций в базе есть: таблицы `user_local_documents`,
  `user_local_document_revisions`, `smartmaktab_private.local_document_sync_config`,
  функции `sync_local_document_*`, `admin_control_personal_subscription`,
  `smartmaktab_private.unlock_subscription_test_on_verified_payment` и колонка
  `school_memberships.subscription_test_locked` присутствуют в снимке.
  Вывод: они применялись не через `supabase db push` (журнал их не записал), а вручную
  или другим инструментом. `local_document_sync_config.allow_legacy_rpcs = true`.

- **Дубликат номера:** `20261202000100` встречается дважды
  (`aliya_school_context_and_audit`, `snapshot_author_from_server`). При `supabase db push`
  это ломает порядок — стоит переименовать одну из них.

## Как это переснять

```sql
-- список таблиц
select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname in ('public','smartmaktab_private') order by 1,2;

-- DDL таблицы (генерируется на стороне Postgres, поэтому всегда актуален)
select format('CREATE TABLE %I.%I (%s);', n.nspname, c.relname,
  string_agg(format('%I %s%s%s', a.attname, format_type(a.atttypid, a.atttypmod),
    case when a.attnotnull then ' NOT NULL' else '' end,
    case when ad.adbin is not null then ' DEFAULT '||pg_get_expr(ad.adbin, ad.adrelid) else '' end),
    e',\n  ' order by a.attnum))
from pg_class c join pg_namespace n on n.oid = c.relnamespace
join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
left join pg_attrdef ad on ad.adrelid = c.oid and ad.adnum = a.attnum
where n.nspname = 'public' and c.relkind = 'r' and c.relname = '<имя>'
group by n.nspname, c.relname;

-- ограничения
select conrelid::regclass, conname, pg_get_constraintdef(oid) from pg_constraint
where connamespace::regnamespace::text in ('public','smartmaktab_private') order by 1,2;

-- политики
select * from pg_policies where schemaname in ('public','smartmaktab_private');

-- функции (тела)
select n.nspname, p.proname, pg_get_functiondef(p.oid) from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public','smartmaktab_private') and p.prokind in ('f','p');
```

Дамп через `pg_dump --schema-only` напрямую недоступен: из песочницы нет TLS-соединения
с `*.supabase.co`, а коннектор Supabase даёт только `execute_query`.

## Границы снимка

- **Данные не снимались** — только структура. Содержимое таблиц (`role_tariffs`, `subscription_plans`,
  `tajikistan_locations`, `document_*`-каталог) в репозиторий не попадает: это живая база заказчика.
- Роли, настройки Auth-провайдеров, edge-функции и секреты — вне снимка.
  Сами edge-функции лежат в `supabase/functions/` (`admin-users`, `doc-storage`, `offline-pair`,
  `register-user`, `verify-payment-receipt`).
- Версии расширений — на дату снимка; они меняются при апгрейде платформы Supabase.

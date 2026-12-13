# Аудит Supabase только для чтения — 2026-12-13

Проект: `waorfkkavzzpbrsvjjln` («smartmaktabtj's Project», регион `ap-southeast-1`,
PostgreSQL `17.12.0.000`). Все действия в этом аудите — **только чтение**:
`select` через управляемое подключение Supabase, список миграций, список edge-функций,
список имён секретов. Миграции, пользователи, платежи, данные и настройки сервера не
изменялись. Ключи и значения секретов не выводились и не копировались.

## 1. Состояние служб

`ACTIVE_HEALTHY`; auth (GoTrue `v2.199.0`), db, rest, storage — healthy.

## 2. Миграции

В журнале `supabase_migrations.schema_migrations` — 36 записей, последняя
`20261201115821 allow_subscription_test_lock_select`. Семь offline-миграций
(`offline_pair_request_replay_guard`, `local_document_sync`, три guard-миграции,
`local_document_conflict_titles_and_compat`) применялись через SQL Editor и в журнале
**отсутствуют** — это известное расхождение, зафиксированное ранее; повторно их
применять нельзя без сверки схемы.

В репозитории есть четыре миграции, которых нет в журнале и которые не входят в
известный набор из семи:

- `20261202000100_snapshot_author_from_server.sql` — намеренно не применяется;
- остальные девять файлов между `20261202000200` и `20261208000300` включительно
  (grant/delete/assign пользователей, запросы учеников, чеки и уведомления, шаблоны
  предметов, категории и недоплаты, админ-управление персональной подпиской, guard'ы
  доступа и чтение тестовой блокировки).

Часть из них может быть уже применена вне журнала, часть — нет; это надо сверять по
объектам, а не по номерам версий. Никаких `supabase db push`
и повторных запусков SQL не выполнялось.

## 3. Схема синхронизации локальных документов

Проверено чтением системного каталога.

| Объект | Состояние |
|---|---|
| `public.user_local_documents` | есть, RLS включён, политик нет (доступ только через `security definer` RPC) |
| `public.user_local_document_revisions` | есть, RLS включён, политик нет |
| `public.offline_pair_requests` | нет (удалена/переименована) |
| `smartmaktab_private.offline_pair_request_uses` | есть |
| `smartmaktab_private.local_document_sync_config` | есть, одна строка: `allow_legacy_rpcs = true` |
| `smartmaktab_private.can_sync_local_documents(uuid,text)` | есть, `security definer`, execute только у `postgres` |
| `smartmaktab_private.set_legacy_local_document_rpcs(boolean)` | есть, execute только у `postgres` |
| `public.sync_local_document_push` (8 аргументов) | есть, сигнатура совпадает с миграцией |
| `public.sync_local_document_list` (3 аргумента) | есть, сигнатура совпадает |
| `public.sync_local_document_delete_checked` (2 аргумента) | есть, сигнатура совпадает |
| `public.sync_local_document_resolve_checked` | есть в **9-аргументной** версии (`p_device_title` присутствует) |
| `sync_local_document_delete` (2 аргумента, legacy) | ещё выдана `authenticated` |
| `sync_local_document_resolve` (3 аргумента, legacy) | ещё выдана `authenticated` |

Вывод: семь offline-миграций действительно применены, включая последнюю —
9-аргументную `resolve_checked`. Легаси-функции `sync_local_document_delete` и
`sync_local_document_resolve` пока доступны (только `authenticated`, не `anon`), потому
что `allow_legacy_rpcs = true`. Задуманное отключение — это переключатель
`set_legacy_local_document_rpcs(false)`; в этом аудите он **не менялся**, поскольку
аудит только для чтения.

## 4. Данные (только счётчики, без содержимого)

`user_local_documents` — 2 строки, `user_local_document_revisions` — 4,
`school_memberships` — 3, `user_profiles` — 4,
`offline_pair_request_uses` — 0.

## 5. Edge-функции

| Slug | Статус | Версия | `verify_jwt` |
|---|---|---|---|
| `verify-payment-receipt` | ACTIVE | 14 | false |
| `doc-storage` | ACTIVE | 6 | false |
| `register-user` | ACTIVE | 8 | false |
| `admin-users` | ACTIVE | 13 | false |
| `offline-pair` | ACTIVE | 1 | true |

## 6. Секреты

Присутствуют (имена, без значений): `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PUBLISHABLE_KEYS`, `SUPABASE_SECRET_KEYS`,
`SUPABASE_DB_URL`, `SUPABASE_JWKS`, `OCR_SPACE_API_KEY`,
`OFFLINE_GRANT_SIGNING_PRIVATE_KEY_BASE64`, `OFFLINE_GRANT_SIGNING_PUBLIC_KEY_BASE64`.

## 7. Публичная конфигурация клиента

`shared/cloud-config.mjs` использует `https://waorfkkavzzpbrsvjjln.supabase.co` и
publishable-ключ `sb_publishable_…` (публичный, доступ ограничен RLS и `security
definer` RPC). Адрес и ключ совпадают с проектом из этого аудита.

Из песочницы, где выполнялся аудит, прямой HTTPS-доступ к
`*.supabase.co` закрыт (разрешены только github/npm/pypi), поэтому живой
REST-вызов из браузера проверить здесь нельзя — проверка прав выполнена через
управляемый SQL-доступ (разделы 3–4). Проверку реального входа и REST нужно
повторить с обычного рабочего места.

## 8. Что этим аудитом не проверено

- Настоящий вход пользователя и его права: браузерные тесты подменяют Supabase mock'ом.
- Реальная выдача офлайн-грантов через `offline-pair`.
- Полное соответствие всех миграций схеме (сверено только ядро синхронизации
  документов и таблицы, перечисленные выше).
- Платежи, OCR и отправка уведомлений.

## 9. Повторяемая проверка с рабочей машины

`scripts/supabase-readonly-check.mjs` повторяет ключевые чтения и ничего не пишет:

```sh
node scripts/supabase-readonly-check.mjs                # только чтения
node scripts/supabase-readonly-check.mjs --write-probe  # плюс отказ записи без сессии
```

Скрипт использует тот же publishable-ключ и адрес из `shared/cloud-config.mjs`, печатает
только первые 18 символов ключа и различает три ответа:

- код `0` — все чтения ответили, приватная таблица закрыта;
- код `1` — проект ответил неожиданно (это и есть находка);
- код `2` — машина вообще не смогла связаться с проектом; это не «утечка» и не «успех».

Сетевой сбой никогда не засчитывается как пройденная проверка. Это поведение закреплено
тестом `tests/supabase-readonly-check.test.mjs` на локальном стенде: здоровый проект,
«утечка» в приватной таблице и полная недоступность.

## 10. Рекомендации (не выполнялись)

1. Сверить журнал миграций с фактической схемой отдельной согласованной процедурой,
   прежде чем включать автоматическое развёртывание.
2. Решить, когда переключать `allow_legacy_rpcs` в `false`: после этого старые
   клиенты перестанут удалять и разрешать конфликты через 2- и 3-аргументные RPC.
3. Проверить `verify_jwt` у `doc-storage`, `admin-users`, `register-user` и
   `verify-payment-receipt` — они полагаются на собственную проверку токена внутри
   функции.

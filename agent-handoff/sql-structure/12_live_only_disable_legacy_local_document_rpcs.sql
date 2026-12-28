-- Миграция из ЖИВОЙ базы SmartMaktab, которой НЕТ файлом в supabase/migrations/ репозитория.
-- Журнал supabase_migrations.schema_migrations: version=20261220090440, name=disable_legacy_local_document_rpcs
-- Текст получен чтением журнала 2026-12-28 (только SELECT, база не менялась).
-- Применять ПОСЛЕДНЕЙ, после всех файлов из папки migrations/.

select smartmaktab_private.set_legacy_local_document_rpcs(false);

revoke execute on function public.sync_local_document_resolve(uuid, text, text)
  from public, anon, authenticated, service_role;

revoke execute on function public.sync_local_document_delete(uuid, integer)
  from public, anon, authenticated, service_role;

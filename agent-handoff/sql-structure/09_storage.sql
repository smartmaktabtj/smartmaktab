-- SmartMaktab — schema snapshot, part 9: Storage.
-- Источник: storage.buckets и storage.objects живой базы waorfkkavzzpbrsvjjln,
-- снято только чтением 2026-12-13.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('doc-drafts-private', 'doc-drafts-private', false, 524288,
   '{application/json,application/gzip,application/octet-stream}'),
  ('doc-templates-private', 'doc-templates-private', false, 15728640,
   '{application/gzip,application/json,application/octet-stream,application/pdf}')
on conflict (id) do nothing;

-- Оба бакета приватные. Объекты читаются и пишутся edge-функцией
-- supabase/functions/doc-storage (service role) — клиент прямого доступа к Storage не имеет,
-- поэтому политик на storage.objects в проекте нет.

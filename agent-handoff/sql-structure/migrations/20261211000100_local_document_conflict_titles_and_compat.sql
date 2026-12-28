-- Conflict title support, server-confirmed receipt titles, and safe legacy RPC
-- compatibility/switchover controls for local document sync.
--
-- Why this migration exists:
-- 1. Earlier schema stored `conflict_html` and `conflict_hash` without `conflict_title`,
--    forcing updated clients to conservatively refuse title-divergent conflicts and
--    preventing lost-conflict recovery when both body and title changed offline.
-- 2. Legacy clients (deployed before checked resolve/delete RPCs) may still call
--    `sync_local_document_resolve` and `sync_local_document_delete` until all web,
--    Android APK, and signed Windows web packages have upgraded.
--    - Legacy RPCs remain enabled by default (`allow_legacy_rpcs = true`) during
--      phased rollout, but `sync_local_document_resolve` refuses when `conflict_title`
--      differs from `title` (`conflict_title_requires_checked_rpc`) so an un-upgraded
--      client cannot silently discard a title change it never displayed.
--    - Checked RPCs (`sync_local_document_resolve_checked`, `sync_local_document_delete_checked`)
--      perform the row update directly without calling the legacy RPCs, so flipping
--      `smartmaktab_private.set_legacy_local_document_rpcs(false)` cleanly disables
--      legacy unverified RPCs once client rollout is complete, with instant rollback.

alter table public.user_local_documents
  add column if not exists conflict_title text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'user_local_documents_conflict_title_check'
      and conrelid = 'public.user_local_documents'::regclass
  ) then
    alter table public.user_local_documents
      add constraint user_local_documents_conflict_title_check
      check (conflict_title is null or char_length(conflict_title) <= 180);
  end if;
end;
$$;

update public.user_local_documents
set conflict_title = title
where conflict_hash is not null
  and conflict_title is null;

create table if not exists smartmaktab_private.local_document_sync_config (
  id boolean primary key default true check (id = true),
  allow_legacy_rpcs boolean not null default true,
  updated_at timestamptz not null default now()
);

revoke all on smartmaktab_private.local_document_sync_config from public, anon, authenticated, service_role;

insert into smartmaktab_private.local_document_sync_config (id, allow_legacy_rpcs)
values (true, true)
on conflict (id) do nothing;

create or replace function smartmaktab_private.legacy_local_document_rpcs_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select coalesce(
    (select c.allow_legacy_rpcs from smartmaktab_private.local_document_sync_config c where c.id = true),
    true
  );
$$;

revoke all on function smartmaktab_private.legacy_local_document_rpcs_enabled() from public, anon, authenticated, service_role;

create or replace function smartmaktab_private.set_legacy_local_document_rpcs(p_allow boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
begin
  if p_allow is null then
    raise exception 'allow flag required' using errcode = '22023';
  end if;
  insert into smartmaktab_private.local_document_sync_config (id, allow_legacy_rpcs, updated_at)
  values (true, p_allow, now())
  on conflict (id) do update
    set allow_legacy_rpcs = excluded.allow_legacy_rpcs,
        updated_at = now();
  return p_allow;
end;
$$;

revoke all on function smartmaktab_private.set_legacy_local_document_rpcs(boolean) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Push one document (with conflict_title and server-confirmed title in receipt)
-- ---------------------------------------------------------------------------
create or replace function public.sync_local_document_push(
  p_client_doc_id text,
  p_org_id uuid,
  p_cabinet_id text,
  p_title text,
  p_html text,
  p_content_hash text,
  p_base_revision integer default 0,
  p_client_token text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  clean_id text := left(btrim(coalesce(p_client_doc_id, '')), 120);
  clean_title text := left(btrim(coalesce(p_title, '')), 180);
  clean_html text := coalesce(p_html, '');
  clean_hash text := lower(btrim(coalesce(p_content_hash, '')));
  base integer := greatest(coalesce(p_base_revision, 0), 0);
  row_current public.user_local_documents%rowtype;
  token_row public.user_local_documents%rowtype;
  quota jsonb;
  next_revision integer;
begin
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if clean_id = '' then
    raise exception 'document id required' using errcode = '22023';
  end if;
  if clean_hash !~ '^[a-f0-9]{16,64}$' then
    raise exception 'content hash required' using errcode = '22023';
  end if;
  if char_length(clean_html) > 8000000 then
    raise exception 'document_too_large' using errcode = '22023';
  end if;
  if not smartmaktab_private.can_sync_local_documents(p_org_id, p_cabinet_id) then
    raise exception 'sync scope denied' using errcode = '42501';
  end if;

  -- Idempotent retry check for accepted saves.
  if p_client_token is not null and char_length(p_client_token) >= 8 then
    select * into token_row
    from public.user_local_documents
    where user_id = actor_id
      and organization_id = p_org_id
      and cabinet_id = p_cabinet_id
      and client_token = p_client_token;
    if found and token_row.client_doc_id <> clean_id then
      raise exception 'client_token_reused' using errcode = '22023';
    end if;
    if found and token_row.deleted_at is null
       and token_row.html = clean_html
       and token_row.title = clean_title
       and token_row.content_hash = clean_hash
       and token_row.conflict_hash is null then
      return jsonb_build_object(
        'ok', true, 'duplicate', true, 'status', 'unchanged',
        'document_id', token_row.id, 'revision', token_row.revision,
        'title', token_row.title,
        'content_hash', token_row.content_hash, 'updated_at', token_row.updated_at
      );
    end if;
  end if;

  select * into row_current
  from public.user_local_documents
  where user_id = actor_id
    and organization_id = p_org_id
    and cabinet_id = p_cabinet_id
    and client_doc_id = clean_id
  for update;

  if not found then
    if base > 0 then
      raise exception 'revision_mismatch' using errcode = '40001';
    end if;
    quota := smartmaktab_private.user_document_quota(actor_id);
    if (quota ->> 'drafts_used')::integer >= (quota ->> 'drafts_limit')::integer then
      raise exception 'draft_quota_exceeded' using errcode = 'P0001';
    end if;
    insert into public.user_local_documents (
      user_id, organization_id, cabinet_id, client_doc_id, title, html,
      content_hash, revision, base_revision, client_token
    ) values (
      actor_id, p_org_id, p_cabinet_id, clean_id, clean_title, clean_html,
      clean_hash, 1, 0, nullif(p_client_token, '')
    ) returning * into row_current;

    insert into public.user_local_document_revisions
      (document_id, user_id, organization_id, cabinet_id, revision, title, html, content_hash, source)
    values (row_current.id, actor_id, p_org_id, p_cabinet_id, 1, clean_title, clean_html, clean_hash, 'save');

    return jsonb_build_object(
      'ok', true, 'duplicate', false, 'status', 'created',
      'document_id', row_current.id, 'revision', 1,
      'title', row_current.title,
      'content_hash', clean_hash, 'updated_at', row_current.updated_at
    );
  end if;

  if row_current.deleted_at is not null then
    raise exception 'document_deleted' using errcode = 'P0001';
  end if;

  if row_current.conflict_hash is not null then
    raise exception 'document_conflict_pending' using errcode = 'P0001';
  end if;

  if row_current.content_hash = clean_hash and row_current.html <> clean_html then
    raise exception 'content_hash_collision' using errcode = '22023';
  end if;

  if row_current.content_hash = clean_hash and row_current.html = clean_html and row_current.title = clean_title then
    return jsonb_build_object(
      'ok', true, 'duplicate', false, 'status', 'unchanged',
      'document_id', row_current.id, 'revision', row_current.revision,
      'title', row_current.title,
      'content_hash', row_current.content_hash, 'updated_at', row_current.updated_at,
      'conflict', false
    );
  end if;

  if base <> row_current.revision then
    update public.user_local_documents
    set conflict_title = clean_title,
        conflict_html = clean_html,
        conflict_hash = clean_hash,
        conflict_revision = base,
        conflict_detected_at = now(),
        updated_at = now()
    where id = row_current.id;

    insert into public.user_local_document_revisions
      (document_id, user_id, organization_id, cabinet_id, revision, title, html, content_hash, source)
    values (row_current.id, actor_id, p_org_id, p_cabinet_id, row_current.revision, clean_title, clean_html, clean_hash, 'conflict_lost');

    return jsonb_build_object(
      'ok', true, 'duplicate', false, 'status', 'conflict',
      'document_id', row_current.id,
      'revision', row_current.revision,
      'title', row_current.title,
      'stored_title', row_current.title,
      'conflict_title', clean_title,
      'content_hash', row_current.content_hash,
      'stored_hash', row_current.content_hash,
      'sent_hash', clean_hash,
      'kept_both', true,
      'updated_at', row_current.updated_at
    );
  end if;

  next_revision := row_current.revision + 1;
  insert into public.user_local_document_revisions
    (document_id, user_id, organization_id, cabinet_id, revision, title, html, content_hash, source)
  values (row_current.id, actor_id, p_org_id, p_cabinet_id, next_revision,
    clean_title, clean_html, clean_hash, 'save');

  update public.user_local_documents
  set title = clean_title,
      html = clean_html,
      content_hash = clean_hash,
      revision = next_revision,
      base_revision = row_current.revision,
      conflict_title = null,
      conflict_html = null,
      conflict_hash = null,
      conflict_revision = null,
      conflict_detected_at = null,
      client_token = nullif(p_client_token, ''),
      updated_at = now()
  where id = row_current.id
  returning * into row_current;

  return jsonb_build_object(
    'ok', true, 'duplicate', false, 'status', 'updated',
    'document_id', row_current.id, 'revision', row_current.revision,
    'title', row_current.title,
    'content_hash', row_current.content_hash, 'updated_at', row_current.updated_at
  );
end;
$$;

revoke all on function public.sync_local_document_push(text, uuid, text, text, text, text, integer, text) from public, anon;
grant execute on function public.sync_local_document_push(text, uuid, text, text, text, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- List documents in scope (now includes conflict_title when a conflict exists)
-- ---------------------------------------------------------------------------
create or replace function public.sync_local_document_list(
  p_org_id uuid,
  p_cabinet_id text,
  p_include_html boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  items jsonb;
begin
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not smartmaktab_private.can_sync_local_documents(p_org_id, p_cabinet_id) then
    raise exception 'sync scope denied' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'document_id', d.id,
    'client_doc_id', d.client_doc_id,
    'title', d.title,
    'conflict_title', case when d.conflict_hash is not null then coalesce(d.conflict_title, d.title) else null end,
    'revision', d.revision,
    'content_hash', d.content_hash,
    'conflict_hash', d.conflict_hash,
    'has_conflict', d.conflict_hash is not null,
    'deleted', d.deleted_at is not null,
    'updated_at', d.updated_at
  ) || case when p_include_html then jsonb_build_object('html', d.html, 'conflict_html', d.conflict_html) else '{}'::jsonb end
  order by d.updated_at desc), '[]'::jsonb)
  into items
  from public.user_local_documents d
  where d.user_id = actor_id
    and d.organization_id = p_org_id
    and d.cabinet_id = p_cabinet_id;

  return jsonb_build_object('ok', true, 'documents', items, 'scope', jsonb_build_object(
    'organization_id', p_org_id, 'cabinet_id', p_cabinet_id
  ));
end;
$$;

revoke all on function public.sync_local_document_list(uuid, text, boolean) from public, anon;
grant execute on function public.sync_local_document_list(uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Checked conflict resolution (supports distinct server/device conflict titles
-- while preserving 8-argument call compatibility via default parameter)
-- ---------------------------------------------------------------------------
drop function if exists public.sync_local_document_resolve_checked(uuid, text, integer, text, text, text, text, text);

create or replace function public.sync_local_document_resolve_checked(
  p_document_id uuid,
  p_choice text,
  p_revision integer,
  p_server_html text,
  p_server_hash text,
  p_title text,
  p_device_html text,
  p_device_hash text,
  p_device_title text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  current_row public.user_local_documents%rowtype;
  expected_device_title text := coalesce(left(btrim(p_device_title), 180), p_title);
  stored_device_title text;
  next_revision integer;
begin
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_choice not in ('server', 'device') then
    raise exception 'invalid choice' using errcode = '22023';
  end if;

  select * into current_row
  from public.user_local_documents
  where id = p_document_id and user_id = actor_id
  for update;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;
  if not smartmaktab_private.can_sync_local_documents(current_row.organization_id, current_row.cabinet_id) then
    raise exception 'sync scope denied' using errcode = '42501';
  end if;
  if current_row.deleted_at is not null then
    raise exception 'document_deleted' using errcode = 'P0001';
  end if;
  if current_row.conflict_hash is null then
    return jsonb_build_object(
      'ok', true,
      'status', 'no_conflict',
      'revision', current_row.revision,
      'title', current_row.title,
      'content_hash', current_row.content_hash
    );
  end if;

  stored_device_title := coalesce(current_row.conflict_title, current_row.title);
  if current_row.revision is distinct from p_revision
     or current_row.title is distinct from p_title
     or current_row.html is distinct from p_server_html
     or current_row.content_hash is distinct from lower(btrim(coalesce(p_server_hash, '')))
     or current_row.conflict_html is distinct from p_device_html
     or current_row.conflict_hash is distinct from lower(btrim(coalesce(p_device_hash, '')))
     or stored_device_title is distinct from expected_device_title then
    raise exception 'conflict_version_changed' using errcode = 'P0001';
  end if;

  if p_choice = 'server' then
    update public.user_local_documents
    set conflict_title = null,
        conflict_html = null,
        conflict_hash = null,
        conflict_revision = null,
        conflict_detected_at = null,
        updated_at = now()
    where id = current_row.id
    returning * into current_row;

    return jsonb_build_object(
      'ok', true,
      'status', 'kept_server',
      'revision', current_row.revision,
      'title', current_row.title,
      'content_hash', current_row.content_hash
    );
  end if;

  next_revision := current_row.revision + 1;
  insert into public.user_local_document_revisions
    (document_id, user_id, organization_id, cabinet_id, revision, title, html, content_hash, source)
  values (
    current_row.id, actor_id, current_row.organization_id, current_row.cabinet_id,
    next_revision, stored_device_title, current_row.conflict_html, current_row.conflict_hash, 'conflict_kept'
  );

  update public.user_local_documents
  set title = stored_device_title,
      html = current_row.conflict_html,
      content_hash = current_row.conflict_hash,
      revision = next_revision,
      base_revision = current_row.revision,
      conflict_title = null,
      conflict_html = null,
      conflict_hash = null,
      conflict_revision = null,
      conflict_detected_at = null,
      updated_at = now()
  where id = current_row.id
  returning * into current_row;

  return jsonb_build_object(
    'ok', true,
    'status', 'kept_device',
    'revision', current_row.revision,
    'title', current_row.title,
    'content_hash', current_row.content_hash
  );
end;
$$;

revoke all on function public.sync_local_document_resolve_checked(uuid, text, integer, text, text, text, text, text, text) from public, anon;
grant execute on function public.sync_local_document_resolve_checked(uuid, text, integer, text, text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Checked soft delete (independent of legacy RPC so legacy can be disabled safely)
-- ---------------------------------------------------------------------------
create or replace function public.sync_local_document_delete_checked(
  p_document_id uuid,
  p_revision integer
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  current_row public.user_local_documents%rowtype;
begin
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into current_row
  from public.user_local_documents
  where id = p_document_id and user_id = actor_id
  for update;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;
  if not smartmaktab_private.can_sync_local_documents(current_row.organization_id, current_row.cabinet_id) then
    raise exception 'sync scope denied' using errcode = '42501';
  end if;
  if p_revision is null or p_revision < 1 or current_row.revision <> p_revision then
    return jsonb_build_object('ok', false, 'status', 'conflict', 'revision', current_row.revision);
  end if;
  if current_row.deleted_at is not null then
    return jsonb_build_object('ok', true, 'status', 'deleted', 'already_deleted', true, 'revision', current_row.revision);
  end if;
  if current_row.conflict_hash is not null then
    return jsonb_build_object('ok', false, 'status', 'conflict', 'revision', current_row.revision);
  end if;

  insert into public.user_local_document_revisions
    (document_id, user_id, organization_id, cabinet_id, revision, title, html, content_hash, source)
  values (
    current_row.id, actor_id, current_row.organization_id, current_row.cabinet_id,
    current_row.revision, current_row.title, current_row.html, current_row.content_hash, 'delete'
  );

  update public.user_local_documents
  set deleted_at = now(), client_token = null, updated_at = now()
  where id = current_row.id;

  return jsonb_build_object('ok', true, 'status', 'deleted', 'already_deleted', false, 'revision', current_row.revision);
end;
$$;

revoke all on function public.sync_local_document_delete_checked(uuid, integer) from public, anon;
grant execute on function public.sync_local_document_delete_checked(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Legacy RPCs: guarded by sunset switch + protected against unseen title conflicts
-- ---------------------------------------------------------------------------
create or replace function public.sync_local_document_resolve(
  p_document_id uuid,
  p_choice text,
  p_client_token text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  row_current public.user_local_documents%rowtype;
  next_revision integer;
begin
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not smartmaktab_private.legacy_local_document_rpcs_enabled() then
    raise exception 'legacy_rpc_deprecated_use_checked' using errcode = 'P0001';
  end if;
  if p_choice not in ('server', 'device') then
    raise exception 'invalid choice' using errcode = '22023';
  end if;

  select * into row_current
  from public.user_local_documents
  where id = p_document_id and user_id = actor_id
  for update;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;
  if not smartmaktab_private.can_sync_local_documents(row_current.organization_id, row_current.cabinet_id) then
    raise exception 'sync scope denied' using errcode = '42501';
  end if;
  if row_current.deleted_at is not null then
    raise exception 'document_deleted' using errcode = 'P0001';
  end if;
  if row_current.conflict_hash is null then
    return jsonb_build_object('ok', true, 'status', 'no_conflict', 'revision', row_current.revision);
  end if;
  if coalesce(row_current.conflict_title, row_current.title) is distinct from row_current.title then
    raise exception 'conflict_title_requires_checked_rpc' using errcode = 'P0001';
  end if;

  if p_choice = 'server' then
    update public.user_local_documents
    set conflict_title = null,
        conflict_html = null,
        conflict_hash = null,
        conflict_revision = null,
        conflict_detected_at = null,
        updated_at = now()
    where id = row_current.id
    returning * into row_current;
    return jsonb_build_object('ok', true, 'status', 'kept_server', 'revision', row_current.revision);
  end if;

  next_revision := row_current.revision + 1;
  insert into public.user_local_document_revisions
    (document_id, user_id, organization_id, cabinet_id, revision, title, html, content_hash, source)
  values (
    row_current.id, actor_id, row_current.organization_id, row_current.cabinet_id,
    next_revision, row_current.title, row_current.conflict_html, row_current.conflict_hash, 'conflict_kept'
  );

  update public.user_local_documents
  set html = row_current.conflict_html,
      content_hash = row_current.conflict_hash,
      revision = next_revision,
      base_revision = row_current.revision,
      conflict_title = null,
      conflict_html = null,
      conflict_hash = null,
      conflict_revision = null,
      conflict_detected_at = null,
      updated_at = now()
  where id = row_current.id
  returning * into row_current;

  return jsonb_build_object('ok', true, 'status', 'kept_device', 'revision', row_current.revision, 'content_hash', row_current.content_hash);
end;
$$;

revoke all on function public.sync_local_document_resolve(uuid, text, text) from public, anon;
grant execute on function public.sync_local_document_resolve(uuid, text, text) to authenticated;

create or replace function public.sync_local_document_delete(
  p_document_id uuid,
  p_base_revision integer default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  row_current public.user_local_documents%rowtype;
begin
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not smartmaktab_private.legacy_local_document_rpcs_enabled() then
    raise exception 'legacy_rpc_deprecated_use_checked' using errcode = 'P0001';
  end if;

  select * into row_current
  from public.user_local_documents
  where id = p_document_id and user_id = actor_id
  for update;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;
  if not smartmaktab_private.can_sync_local_documents(row_current.organization_id, row_current.cabinet_id) then
    raise exception 'sync scope denied' using errcode = '42501';
  end if;
  if row_current.conflict_hash is not null then
    return jsonb_build_object('ok', false, 'status', 'conflict', 'revision', row_current.revision);
  end if;
  if p_base_revision is not null and p_base_revision <> row_current.revision then
    return jsonb_build_object('ok', false, 'status', 'conflict', 'revision', row_current.revision);
  end if;
  if row_current.deleted_at is not null then
    return jsonb_build_object('ok', true, 'status', 'deleted', 'revision', row_current.revision);
  end if;

  insert into public.user_local_document_revisions
    (document_id, user_id, organization_id, cabinet_id, revision, title, html, content_hash, source)
  values (
    row_current.id, actor_id, row_current.organization_id, row_current.cabinet_id,
    row_current.revision, row_current.title, row_current.html, row_current.content_hash, 'delete'
  );

  update public.user_local_documents
  set deleted_at = now(), client_token = null, updated_at = now()
  where id = row_current.id;

  return jsonb_build_object('ok', true, 'status', 'deleted', 'revision', row_current.revision);
end;
$$;

revoke all on function public.sync_local_document_delete(uuid, integer) from public, anon;
grant execute on function public.sync_local_document_delete(uuid, integer) to authenticated;

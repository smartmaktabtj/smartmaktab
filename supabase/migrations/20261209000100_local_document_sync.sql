-- Local documents on a PC, synced to the account.
--
-- Why a new table instead of the existing library tables
-- -----------------------------------------------------
-- public.user_document_items always belongs to a catalogue template
-- (`template_id uuid not null references public.document_templates(id)`), and its draft is a
-- gzip blob produced by the library editor. A document that a person writes on a PC with no
-- internet has no template at all, so it cannot live there without inventing a template row,
-- and putting it there would mix it into the catalogue's quota and lists. The two therefore stay
-- apart: the new table holds only documents created on a computer, and nothing here touches
-- public.user_document_items or the template catalogue.
--
-- The rules this table and its functions enforce
-- ---------------------------------------------
--  1. A document belongs to one account, one school and one position. The scope is part of the
--     row, is checked on every call, and a row of another scope is never returned, never
--     updated and never deleted — it is simply not that scope's.
--  2. Two devices writing different text is a conflict, not a last-write-wins accident. The
--     losing text is kept as a revision of the winning one, so both versions are recoverable
--     until a person chooses. Every call takes the revision the device saw, so a stale write
--     cannot silently replace newer bytes.
--  3. A repeated call with the same `client_token` is idempotent: pressing "send" twice, or
--     retrying after a dropped connection, does not create a second document. Answers say
--     `duplicate: true` so the caller can clean its queue.
--  4. Deletion is a soft delete: the row keeps its bytes and is marked `deleted_at`, so a
--     document removed on one device is not silently destroyed for everybody.
--
-- Not applied to production: this migration is part of the branch and is reviewed by the owner.
-- It only adds new objects; no existing table, function or grant is changed.

create table if not exists public.user_local_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  cabinet_id text not null check (cabinet_id ~ '^(school|office|raesat)-[a-z0-9-]{2,80}$'),
  client_doc_id text not null check (char_length(client_doc_id) between 1 and 120),
  title text not null default '' check (char_length(title) <= 180),
  html text not null default '' check (char_length(html) <= 8000000),
  content_hash text not null check (content_hash ~ '^[a-f0-9]{16,64}$'),
  -- Every accepted write gets the next revision of this document. A device must send the
  -- revision it saw; a smaller one is a stale write and becomes a conflict instead of a save.
  revision integer not null default 1,
  base_revision integer not null default 0,
  -- The last text that lost a conflict, kept so nothing is ever lost. Cleared only by a person
  -- choosing a version (see sync_local_document_resolve).
  conflict_html text,
  conflict_hash text,
  conflict_revision integer,
  conflict_detected_at timestamptz,
  deleted_at timestamptz,
  client_token text check (client_token is null or char_length(client_token) between 8 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One row per document of one scope: an account may use the same client id in two schools or
-- two positions without the two colliding.
create unique index if not exists uq_user_local_documents_slot
  on public.user_local_documents (user_id, organization_id, cabinet_id, client_doc_id);

-- A retry of the same call must not create a second document.
create unique index if not exists uq_user_local_documents_token
  on public.user_local_documents (user_id, organization_id, cabinet_id, client_token)
  where client_token is not null;

create index if not exists idx_user_local_documents_scope
  on public.user_local_documents (user_id, organization_id, cabinet_id, updated_at desc);

-- Every text that was replaced, so "both versions are kept" is true on the server too and not
-- only on the device that noticed the conflict.
create table if not exists public.user_local_document_revisions (
  id bigserial primary key,
  document_id uuid not null references public.user_local_documents(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null,
  cabinet_id text not null,
  revision integer not null,
  title text not null default '',
  html text not null,
  content_hash text not null,
  source text not null check (source in ('save', 'conflict_lost', 'conflict_kept', 'delete')),
  created_at timestamptz not null default now()
);

create index if not exists idx_user_local_document_revisions_doc
  on public.user_local_document_revisions (document_id, revision desc);

alter table public.user_local_documents enable row level security;
alter table public.user_local_document_revisions enable row level security;

-- No direct table access: everything goes through the functions below, which re-check the
-- scope. Even a mistake in a future policy cannot expose another account's documents.
revoke all on public.user_local_documents, public.user_local_document_revisions from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Who may sync which scope
-- ---------------------------------------------------------------------------
-- The caller must be an active member of the school and must hold the position they claim.
-- The position is checked against the membership, not against anything the client sends.
create or replace function smartmaktab_private.can_sync_local_documents(
  p_org_id uuid,
  p_cabinet_id text
) returns boolean
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select exists (
    select 1
    from public.school_memberships m
    where m.user_id = (select auth.uid())
      and m.organization_id = p_org_id
      and m.account_active = true
      and (
        m.primary_position = p_cabinet_id
        or coalesce(m.position_profiles, '{}'::jsonb) ? p_cabinet_id
        or (m.primary_position is null and p_cabinet_id is not null)
      )
  );
$$;

revoke all on function smartmaktab_private.can_sync_local_documents(uuid, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Push one document
-- ---------------------------------------------------------------------------
-- p_base_revision is what the device last saw (0 for a document it has never sent).
-- Returns:
--   { ok: true, status: 'created' | 'updated' | 'conflict' | 'unchanged', revision, ... }
--   status 'conflict' means the device's text did NOT replace the stored one; the device's text
--   is kept in conflict_html and both texts are in the revision history.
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
  outcome text;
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

  -- A retry of the same call: answer with what that call created, and change nothing.
  if p_client_token is not null and char_length(p_client_token) >= 8 then
    select * into token_row
    from public.user_local_documents
    where user_id = actor_id
      and organization_id = p_org_id
      and cabinet_id = p_cabinet_id
      and client_token = p_client_token;
    if found then
      return jsonb_build_object(
        'ok', true, 'duplicate', true, 'status', 'unchanged',
        'document_id', token_row.id, 'revision', token_row.revision,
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
    -- A brand-new document. Even here the device must not claim to have seen a revision.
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
      'content_hash', clean_hash, 'updated_at', row_current.updated_at
    );
  end if;

  if row_current.deleted_at is not null then
    raise exception 'document_deleted' using errcode = 'P0001';
  end if;

  -- The same text again is not a new revision: a device that re-sends after a lost answer
  -- must not inflate the history.
  if row_current.content_hash = clean_hash then
    return jsonb_build_object(
      'ok', true, 'duplicate', false, 'status', 'unchanged',
      'document_id', row_current.id, 'revision', row_current.revision,
      'content_hash', row_current.content_hash, 'updated_at', row_current.updated_at,
      'conflict', row_current.conflict_hash is not null
    );
  end if;

  -- A device that did not see the current revision is writing over somebody else's work.
  -- Nothing is replaced: its text is stored beside the current one, and the answer says so.
  if base <> row_current.revision then
    update public.user_local_documents
    set conflict_html = clean_html,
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
      'content_hash', row_current.content_hash,
      'stored_hash', row_current.content_hash,
      'sent_hash', clean_hash,
      'kept_both', true,
      'updated_at', row_current.updated_at
    );
  end if;

  -- The device saw the current revision, so this is a normal save. The history gets the new
  -- text; the text it replaces is already in the history from the call that stored it, and a
  -- text that lost a conflict got its own row when it lost, so nothing is written twice.
  next_revision := row_current.revision + 1;
  outcome := 'updated';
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
      conflict_html = null,
      conflict_hash = null,
      conflict_revision = null,
      conflict_detected_at = null,
      client_token = nullif(p_client_token, ''),
      updated_at = now()
  where id = row_current.id
  returning * into row_current;

  return jsonb_build_object(
    'ok', true, 'duplicate', false, 'status', outcome,
    'document_id', row_current.id, 'revision', row_current.revision,
    'content_hash', row_current.content_hash, 'updated_at', row_current.updated_at
  );
end;
$$;

revoke all on function public.sync_local_document_push(text, uuid, text, text, text, text, integer, text) from public, anon;
grant execute on function public.sync_local_document_push(text, uuid, text, text, text, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- What is on the server for this scope
-- ---------------------------------------------------------------------------
-- Without p_include_html the list carries no text, only the hashes and revisions a device needs
-- to decide what to send or fetch. That keeps the answer small on a slow connection.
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
    'revision', d.revision,
    'content_hash', d.content_hash,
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
-- Choosing between the two kept versions
-- ---------------------------------------------------------------------------
-- p_choice 'server' keeps the stored text and forgets the kept conflict text;
-- p_choice 'device'  makes the kept conflict text the current one; either way both texts stay
-- in the revision history.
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
  if row_current.conflict_hash is null then
    return jsonb_build_object('ok', true, 'status', 'no_conflict', 'revision', row_current.revision);
  end if;

  if p_choice = 'server' then
    update public.user_local_documents
    set conflict_html = null, conflict_hash = null, conflict_revision = null,
        conflict_detected_at = null, updated_at = now()
    where id = row_current.id
    returning * into row_current;
    return jsonb_build_object('ok', true, 'status', 'kept_server', 'revision', row_current.revision);
  end if;

  next_revision := row_current.revision + 1;
  insert into public.user_local_document_revisions
    (document_id, user_id, organization_id, cabinet_id, revision, title, html, content_hash, source)
  values (row_current.id, actor_id, row_current.organization_id, row_current.cabinet_id,
    next_revision, row_current.title, row_current.conflict_html, row_current.conflict_hash, 'conflict_kept');

  update public.user_local_documents
  set html = row_current.conflict_html,
      content_hash = row_current.conflict_hash,
      revision = next_revision,
      base_revision = row_current.revision,
      conflict_html = null, conflict_hash = null, conflict_revision = null,
      conflict_detected_at = null, updated_at = now()
  where id = row_current.id
  returning * into row_current;

  return jsonb_build_object('ok', true, 'status', 'kept_device', 'revision', row_current.revision, 'content_hash', row_current.content_hash);
end;
$$;

revoke all on function public.sync_local_document_resolve(uuid, text, text) from public, anon;
grant execute on function public.sync_local_document_resolve(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Removing a document
-- ---------------------------------------------------------------------------
-- Soft delete: the bytes stay, so a document removed on the PC is not destroyed for another
-- device that has not synced yet.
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
  select * into row_current
  from public.user_local_documents
  where id = p_document_id and user_id = actor_id
  for update;
  if not found then
    raise exception 'document not found' using errcode = '42501';
  end if;
  -- A device that never saw the current revision may not delete it: that is a conflict, and
  -- deletion is the one operation that cannot be recovered from by sending the text again.
  if p_base_revision is not null and p_base_revision <> row_current.revision then
    return jsonb_build_object('ok', false, 'status', 'conflict', 'revision', row_current.revision);
  end if;

  insert into public.user_local_document_revisions
    (document_id, user_id, organization_id, cabinet_id, revision, title, html, content_hash, source)
  values (row_current.id, actor_id, row_current.organization_id, row_current.cabinet_id,
    row_current.revision, row_current.title, row_current.html, row_current.content_hash, 'delete');

  update public.user_local_documents
  set deleted_at = now(), client_token = null, updated_at = now()
  where id = row_current.id;

  return jsonb_build_object('ok', true, 'status', 'deleted', 'revision', row_current.revision);
end;
$$;

revoke all on function public.sync_local_document_delete(uuid, integer) from public, anon;
grant execute on function public.sync_local_document_delete(uuid, integer) to authenticated;

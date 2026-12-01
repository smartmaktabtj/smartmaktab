-- Enforce personal subscription in the common organisation and management authorizers.
-- Payment and workspace identity remain available through their dedicated endpoints.
create or replace function smartmaktab_private.can_read_org(target uuid) returns boolean
language sql stable security definer set search_path = '' set row_security = off as $$
  select exists (
    select 1 from public.school_memberships m
    where m.user_id = (select auth.uid())
      and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
      and m.verification_status = 'verified'
      and (
        m.organization_id = target
        or (m.role in ('authority_viewer','maorif') and exists (
          select 1 from public.organizations child
          where child.id = target
            and (
              child.parent_id = m.organization_id
              or exists (
                select 1 from public.organizations mid
                where mid.id = child.parent_id
                  and mid.kind = 'education_authority'
                  and mid.parent_id = m.organization_id
              )
            )
        ))
      )
  );
$$;

create or replace function smartmaktab_private.can_write_school(target uuid) returns boolean
language sql stable security definer set search_path = '' set row_security = off as $$
  select exists (
    select 1 from public.school_memberships m
    where m.user_id = (select auth.uid())
      and m.organization_id = target
      and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
      and m.verification_status = 'verified'
      and m.role in ('school_admin','director','deputy','staff','teacher')
  );
$$;

create or replace function smartmaktab_private.summary_allowed(target uuid, access text) returns boolean
language sql stable security definer set search_path = '' set row_security = off as $$
  select case access
    when 'director' then exists (
      select 1 from public.school_memberships m
      where m.user_id = (select auth.uid())
        and m.organization_id = target
        and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
        and m.verification_status = 'verified'
        and m.role in ('director','school_admin')
    )
    when 'maorif' then exists (
      select 1 from public.school_memberships m
      join smartmaktab_private.summary_scope s on s.authority_id = m.organization_id
      where m.user_id = (select auth.uid())
        and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
        and m.verification_status = 'verified'
        and m.role in ('authority_viewer','maorif')
        and s.school_id = target
        and s.level = 'maorif'
    )
    else false
  end;
$$;

create or replace function smartmaktab_private.can_review_school_as_authority(target uuid) returns boolean
language sql stable security definer set search_path = '' set row_security = off as $$
  select exists (
    select 1 from public.school_memberships m
    join public.organizations s on s.id = target and s.kind = 'school'
    where m.user_id = (select auth.uid())
      and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
      and m.verification_status = 'verified'
      and m.role in ('authority_viewer','maorif')
      and (
        s.parent_id = m.organization_id
        or exists (
          select 1 from public.organizations mid
          where mid.id = s.parent_id
            and mid.kind = 'education_authority'
            and mid.parent_id = m.organization_id
        )
        or exists (
          select 1 from smartmaktab_private.summary_scope sc
          where sc.school_id = s.id and sc.authority_id = m.organization_id
        )
      )
  );
$$;

create or replace function smartmaktab_private.is_school_director(target uuid) returns boolean
language sql stable security definer set search_path = '' set row_security = off as $$
  select exists (
    select 1 from public.school_memberships m
    where m.user_id = (select auth.uid())
      and m.organization_id = target
      and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
      and m.verification_status = 'verified'
      and (
        m.role in ('director','school_admin')
        or m.primary_position = 'school-director'
        or 'school-director' = any(coalesce(m.extra_positions, '{}'::text[]))
      )
  );
$$;

create or replace function smartmaktab_private.is_school_account_verifier(target uuid) returns boolean
language sql stable security definer set search_path = '' set row_security = off as $$
  select exists (
    select 1 from public.school_memberships m
    where m.user_id = (select auth.uid())
      and m.organization_id = target
      and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
      and m.verification_status = 'verified'
      and (
        m.role in ('director','school_admin')
        or m.primary_position in ('school-director','school-academic-deputy','school-upbringing-deputy','school-records-clerk')
        or coalesce(m.extra_positions, '{}'::text[]) && array['school-director','school-academic-deputy','school-upbringing-deputy','school-records-clerk']::text[]
      )
  );
$$;

create or replace function smartmaktab_private.can_manage_membership(
  p_actor_id uuid,
  p_target_mem_id uuid
) returns boolean
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  t_mem public.school_memberships%rowtype;
  t_org public.organizations%rowtype;
  is_t_dev boolean := false;
  is_t_director boolean := false;
  is_t_office_head boolean := false;
  is_t_raesat_head boolean := false;
begin
  if p_actor_id is null or p_target_mem_id is null then
    return false;
  end if;

  select * into t_mem from public.school_memberships where id = p_target_mem_id;
  if not found then
    return false;
  end if;

  if t_mem.user_id = p_actor_id then
    return false;
  end if;

  select exists (
    select 1 from smartmaktab_private.platform_developers d where d.user_id = t_mem.user_id
  ) into is_t_dev;
  if is_t_dev then
    return false;
  end if;

  if exists (select 1 from smartmaktab_private.platform_developers d where d.user_id = p_actor_id) then
    return true;
  end if;

  select * into t_org from public.organizations where id = t_mem.organization_id;
  if not found then
    return false;
  end if;

  if t_org.kind = 'school' then
    is_t_director := coalesce(t_mem.primary_position, '') = 'school-director'
      or t_mem.role in ('director', 'school_admin')
      or 'school-director' = any(coalesce(t_mem.extra_positions, '{}'::text[]));

    -- School director manages all school members
    if exists (
      select 1 from public.school_memberships m
      where m.user_id = p_actor_id
        and m.organization_id = t_org.id
        and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
        and m.verification_status = 'verified'
        and (
          m.role in ('director', 'school_admin')
          or m.primary_position = 'school-director'
          or 'school-director' = any(coalesce(m.extra_positions, '{}'::text[]))
        )
    ) then
      return true;
    end if;

    -- Academic deputy / upbringing deputy / records clerk manage non-director school staff
    if not is_t_director and exists (
      select 1 from public.school_memberships m
      where m.user_id = p_actor_id
        and m.organization_id = t_org.id
        and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
        and m.verification_status = 'verified'
        and (
          m.primary_position in ('school-academic-deputy', 'school-upbringing-deputy', 'school-records-clerk')
          or coalesce(m.extra_positions, '{}'::text[]) && array['school-academic-deputy', 'school-upbringing-deputy', 'school-records-clerk']::text[]
        )
    ) then
      return true;
    end if;

    -- Maorif / Raesat in parent hierarchy manage schools in their jurisdiction
    if exists (
      select 1 from public.school_memberships m
      where m.user_id = p_actor_id
        and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
        and m.verification_status = 'verified'
        and m.role in ('authority_viewer', 'maorif')
        and (
          t_org.parent_id = m.organization_id
          or exists (
            select 1 from public.organizations mid
            where mid.id = t_org.parent_id
              and mid.kind = 'education_authority'
              and mid.parent_id = m.organization_id
          )
          or exists (
            select 1 from smartmaktab_private.summary_scope sc
            where sc.school_id = t_org.id and sc.authority_id = m.organization_id
          )
        )
    ) then
      return true;
    end if;

    return false;
  end if;

  if t_org.kind = 'education_authority' and t_org.authority_tier = 'maorif' then
    is_t_office_head := coalesce(t_mem.primary_position, '') = 'office-head'
      or 'office-head' = any(coalesce(t_mem.extra_positions, '{}'::text[]));

    -- Office head manages office clerks in the same Maorif
    if not is_t_office_head and exists (
      select 1 from public.school_memberships m
      where m.user_id = p_actor_id
        and m.organization_id = t_org.id
        and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
        and m.verification_status = 'verified'
        and (
          m.primary_position = 'office-head'
          or 'office-head' = any(coalesce(m.extra_positions, '{}'::text[]))
        )
    ) then
      return true;
    end if;

    -- Raesat manages Maorif accounts in its region
    if exists (
      select 1 from public.school_memberships m
      join public.organizations a_org on a_org.id = m.organization_id
      where m.user_id = p_actor_id
        and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
        and m.verification_status = 'verified'
        and a_org.kind = 'education_authority'
        and a_org.authority_tier = 'raesat'
        and (
          t_org.parent_id = a_org.id
          or (a_org.region_name is not null and a_org.region_name = t_org.region_name)
        )
    ) then
      return true;
    end if;

    return false;
  end if;

  if t_org.kind = 'education_authority' and t_org.authority_tier = 'raesat' then
    is_t_raesat_head := coalesce(t_mem.primary_position, '') = 'raesat-head'
      or 'raesat-head' = any(coalesce(t_mem.extra_positions, '{}'::text[]));

    if not is_t_raesat_head and exists (
      select 1 from public.school_memberships m
      where m.user_id = p_actor_id
        and m.organization_id = t_org.id
        and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
        and m.verification_status = 'verified'
        and (
          m.primary_position = 'raesat-head'
          or 'raesat-head' = any(coalesce(m.extra_positions, '{}'::text[]))
        )
    ) then
      return true;
    end if;

    return false;
  end if;

  return false;
end;
$$;

create or replace function smartmaktab_private.can_approve_student_updates(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select smartmaktab_private.is_developer() or exists (
    select 1 from public.school_memberships m
    where m.user_id = (select auth.uid())
      and m.organization_id = p_org_id
      and m.account_active = true
      and m.subscription_status in ('trial', 'active')
      and m.subscription_expires_at > now()
      and not m.subscription_test_locked
      and m.verification_status = 'verified'
      and (
        m.role in ('school_admin','director','deputy')
        or m.primary_position in ('school-director','school-records-clerk','school-academic-deputy','school-upbringing-deputy','school-primary-deputy','school-class-teacher')
        or coalesce(m.extra_positions, '{}'::text[]) && array['school-director','school-records-clerk','school-academic-deputy','school-upbringing-deputy','school-primary-deputy','school-class-teacher']::text[]
      )
  );
$$;

-- User-owned documents are shared across a user's organisations. They require at
-- least one active personal subscription; org-scoped calls additionally require
-- the subscription for the specific organisation.
create or replace function smartmaktab_private.has_personal_subscription(p_org_id uuid default null)
returns boolean language sql stable security definer set search_path = '' set row_security = off as $$
  select auth.uid() is not null and (
    smartmaktab_private.is_developer()
    or smartmaktab_private.is_active_admin_manager()
    or exists (
      select 1 from public.school_memberships m
      where m.user_id = auth.uid() and (p_org_id is null or m.organization_id = p_org_id)
        and m.account_active = true and m.subscription_status in ('trial','active')
        and m.subscription_expires_at > now() and not m.subscription_test_locked
    )
  );
$$;
revoke all on function smartmaktab_private.has_personal_subscription(uuid) from public, anon;
grant execute on function smartmaktab_private.has_personal_subscription(uuid) to authenticated;

-- These restrictive policies cannot be bypassed by another permissive policy.
create policy subscription_doc_categories on public.document_categories as restrictive for select to authenticated
  using (smartmaktab_private.has_personal_subscription(null));
create policy subscription_doc_subcategories on public.document_subcategories as restrictive for select to authenticated
  using (smartmaktab_private.has_personal_subscription(null));
create policy subscription_doc_templates on public.document_templates as restrictive for select to authenticated
  using (smartmaktab_private.has_personal_subscription(null));
create policy subscription_doc_folders on public.user_document_folders as restrictive for select to authenticated
  using (smartmaktab_private.has_personal_subscription(null));
create policy subscription_doc_items on public.user_document_items as restrictive for select to authenticated
  using (smartmaktab_private.has_personal_subscription(null));
create policy subscription_doc_audit on public.document_print_audit as restrictive for select to authenticated
  using (smartmaktab_private.has_personal_subscription(null));

-- Subscription guard for create_user_document_folder.
create or replace function public.create_user_document_folder(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  name_clean text := left(btrim(coalesce(p_name, '')), 80);
  quota jsonb;
  out_row public.user_document_folders%rowtype;
begin
  if not smartmaktab_private.has_personal_subscription(null) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if name_clean = '' then
    raise exception 'folder name required' using errcode = '22023';
  end if;

  quota := smartmaktab_private.user_document_quota(actor_id);
  if (quota ->> 'folders_used')::integer >= (quota ->> 'folders_limit')::integer then
    raise exception 'folder_quota_exceeded' using errcode = 'P0001';
  end if;

  insert into public.user_document_folders (user_id, name)
  values (actor_id, name_clean)
  returning * into out_row;

  return jsonb_build_object(
    'folder', jsonb_build_object('id', out_row.id, 'name', out_row.name, 'sort_order', out_row.sort_order, 'created_at', out_row.created_at),
    'quota', smartmaktab_private.user_document_quota(actor_id)
  );
end;
$$;

-- Subscription guard for rename_user_document_folder.
create or replace function public.rename_user_document_folder(p_id uuid, p_name text)
returns boolean
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  name_clean text := left(btrim(coalesce(p_name, '')), 80);
  cnt integer := 0;
begin
  if not smartmaktab_private.has_personal_subscription(null) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if name_clean = '' then
    raise exception 'folder name required' using errcode = '22023';
  end if;
  update public.user_document_folders
  set name = name_clean, updated_at = now()
  where id = p_id and user_id = actor_id;
  get diagnostics cnt = row_count;
  return cnt > 0;
end;
$$;

-- Subscription guard for delete_user_document_folder.
create or replace function public.delete_user_document_folder(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  cnt integer := 0;
begin
  if not smartmaktab_private.has_personal_subscription(null) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  delete from public.user_document_folders where id = p_id and user_id = actor_id;
  get diagnostics cnt = row_count;
  return cnt > 0;
end;
$$;

-- Subscription guard for toggle_user_document_favorite.
create or replace function public.toggle_user_document_favorite(
  p_template_id uuid,
  p_favorite boolean default true
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  zero_id uuid := '00000000-0000-0000-0000-000000000000'::uuid;
  item_row public.user_document_items%rowtype;
begin
  if not smartmaktab_private.has_personal_subscription(null) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_template_id is null or not exists (select 1 from public.document_templates where id = p_template_id) then
    raise exception 'template not found' using errcode = '22023';
  end if;

  select * into item_row
  from public.user_document_items
  where user_id = actor_id and template_id = p_template_id and folder_id is null;

  if not found then
    if coalesce(p_favorite, true) then
      insert into public.user_document_items (user_id, template_id, folder_id, is_favorite)
      values (actor_id, p_template_id, null, true)
      returning * into item_row;
    else
      return jsonb_build_object('removed', true, 'quota', smartmaktab_private.user_document_quota(actor_id));
    end if;
  else
    if not coalesce(p_favorite, true) and not item_row.has_draft then
      delete from public.user_document_items where id = item_row.id;
      return jsonb_build_object('removed', true, 'quota', smartmaktab_private.user_document_quota(actor_id));
    end if;
    update public.user_document_items
    set is_favorite = coalesce(p_favorite, true), updated_at = now()
    where id = item_row.id
    returning * into item_row;
  end if;

  return jsonb_build_object(
    'item', jsonb_build_object(
      'id', item_row.id,
      'template_id', item_row.template_id,
      'folder_id', item_row.folder_id,
      'is_favorite', item_row.is_favorite,
      'custom_title', item_row.custom_title,
      'has_draft', item_row.has_draft,
      'draft_storage_path', item_row.draft_storage_path,
      'draft_size_bytes', item_row.draft_size_bytes
    ),
    'quota', smartmaktab_private.user_document_quota(actor_id)
  );
end;
$$;

-- Subscription guard for copy_template_to_user_folder.
create or replace function public.copy_template_to_user_folder(
  p_template_id uuid,
  p_folder_id uuid,
  p_custom_title text default ''
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  title_clean text := left(btrim(coalesce(p_custom_title, '')), 180);
  item_row public.user_document_items%rowtype;
begin
  if not smartmaktab_private.has_personal_subscription(null) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_template_id is null or not exists (select 1 from public.document_templates where id = p_template_id) then
    raise exception 'template not found' using errcode = '22023';
  end if;
  if p_folder_id is null or not exists (select 1 from public.user_document_folders where id = p_folder_id and user_id = actor_id) then
    raise exception 'folder not found' using errcode = '22023';
  end if;

  insert into public.user_document_items (user_id, template_id, folder_id, custom_title, has_draft)
  values (actor_id, p_template_id, p_folder_id, title_clean, false)
  on conflict (user_id, template_id, coalesce(folder_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do update set
    custom_title = case when title_clean <> '' then title_clean else public.user_document_items.custom_title end,
    updated_at = now()
  returning * into item_row;

  return jsonb_build_object(
    'item', jsonb_build_object(
      'id', item_row.id,
      'template_id', item_row.template_id,
      'folder_id', item_row.folder_id,
      'is_favorite', item_row.is_favorite,
      'custom_title', item_row.custom_title,
      'has_draft', item_row.has_draft,
      'draft_storage_path', item_row.draft_storage_path,
      'draft_size_bytes', item_row.draft_size_bytes
    ),
    'quota', smartmaktab_private.user_document_quota(actor_id)
  );
end;
$$;

-- Subscription guard for remove_user_document_item.
create or replace function public.remove_user_document_item(p_item_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
begin
  if not smartmaktab_private.has_personal_subscription(null) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  delete from public.user_document_items where id = p_item_id and user_id = actor_id;
  return jsonb_build_object('quota', smartmaktab_private.user_document_quota(actor_id));
end;
$$;

-- Subscription guard for save_user_document_draft.
create or replace function public.save_user_document_draft(
  p_template_id uuid,
  p_folder_id uuid default null,
  p_custom_title text default '',
  p_draft_storage_path text default '',
  p_draft_gzip_b64 text default '',
  p_size_bytes integer default 0
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  title_clean text := left(btrim(coalesce(p_custom_title, '')), 180);
  spath text := left(btrim(coalesce(p_draft_storage_path, '')), 300);
  b64 text := coalesce(p_draft_gzip_b64, '');
  existing public.user_document_items%rowtype;
  quota jsonb;
  item_row public.user_document_items%rowtype;
begin
  if not smartmaktab_private.has_personal_subscription(null) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_template_id is null or not exists (select 1 from public.document_templates where id = p_template_id) then
    raise exception 'template not found' using errcode = '22023';
  end if;
  if p_folder_id is not null and not exists (select 1 from public.user_document_folders where id = p_folder_id and user_id = actor_id) then
    raise exception 'folder not found' using errcode = '22023';
  end if;
  if char_length(b64) > 250000 then
    raise exception 'draft payload too large' using errcode = '22023';
  end if;
  if spath <> '' and split_part(spath, '/', 1) <> actor_id::text then
    raise exception 'invalid draft storage path' using errcode = '42501';
  end if;

  select * into existing
  from public.user_document_items
  where user_id = actor_id
    and template_id = p_template_id
    and folder_id is not distinct from p_folder_id;

  if not found or not existing.has_draft then
    quota := smartmaktab_private.user_document_quota(actor_id);
    if (quota ->> 'drafts_used')::integer >= (quota ->> 'drafts_limit')::integer then
      raise exception 'draft_quota_exceeded' using errcode = 'P0001';
    end if;
  end if;

  if found then
    update public.user_document_items
    set custom_title = case when title_clean <> '' then title_clean else custom_title end,
        has_draft = true,
        draft_storage_path = spath,
        draft_gzip_b64 = case when spath <> '' then '' else b64 end,
        draft_size_bytes = greatest(0, coalesce(p_size_bytes, 0)),
        updated_at = now()
    where id = existing.id
    returning * into item_row;
  else
    insert into public.user_document_items (
      user_id, template_id, folder_id, custom_title, has_draft,
      draft_storage_path, draft_gzip_b64, draft_size_bytes
    ) values (
      actor_id, p_template_id, p_folder_id, title_clean, true,
      spath, case when spath <> '' then '' else b64 end, greatest(0, coalesce(p_size_bytes, 0))
    ) returning * into item_row;
  end if;

  return jsonb_build_object(
    'item', jsonb_build_object(
      'id', item_row.id,
      'template_id', item_row.template_id,
      'folder_id', item_row.folder_id,
      'is_favorite', item_row.is_favorite,
      'custom_title', item_row.custom_title,
      'has_draft', item_row.has_draft,
      'draft_storage_path', item_row.draft_storage_path,
      'draft_gzip_b64', item_row.draft_gzip_b64,
      'draft_size_bytes', item_row.draft_size_bytes,
      'updated_at', item_row.updated_at
    ),
    'quota', smartmaktab_private.user_document_quota(actor_id)
  );
end;
$$;

-- Subscription guard for reset_user_document_draft.
create or replace function public.reset_user_document_draft(p_item_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  item_row public.user_document_items%rowtype;
begin
  if not smartmaktab_private.has_personal_subscription(null) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select * into item_row
  from public.user_document_items
  where id = p_item_id and user_id = actor_id;
  if not found then
    return jsonb_build_object('removed', true, 'quota', smartmaktab_private.user_document_quota(actor_id));
  end if;

  if item_row.folder_id is null and not item_row.is_favorite then
    delete from public.user_document_items where id = item_row.id;
    return jsonb_build_object('removed', true, 'quota', smartmaktab_private.user_document_quota(actor_id));
  end if;

  update public.user_document_items
  set has_draft = false,
      draft_storage_path = '',
      draft_gzip_b64 = '',
      draft_size_bytes = 0,
      updated_at = now()
  where id = item_row.id
  returning * into item_row;

  return jsonb_build_object(
    'item', jsonb_build_object(
      'id', item_row.id,
      'template_id', item_row.template_id,
      'folder_id', item_row.folder_id,
      'is_favorite', item_row.is_favorite,
      'custom_title', item_row.custom_title,
      'has_draft', false,
      'draft_storage_path', '',
      'draft_gzip_b64', '',
      'draft_size_bytes', 0
    ),
    'quota', smartmaktab_private.user_document_quota(actor_id)
  );
end;
$$;

-- Subscription guard for log_document_print.
create or replace function public.log_document_print(
  p_template_id uuid default null,
  p_org_id uuid default null,
  p_folder_item_id uuid default null,
  p_title text default '',
  p_platform text default 'web'
) returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  out_id uuid;
begin
  if not smartmaktab_private.has_personal_subscription(null) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  insert into public.document_print_audit (
    user_id, organization_id, template_id, folder_item_id, title, client_platform
  ) values (
    actor_id,
    p_org_id,
    p_template_id,
    p_folder_item_id,
    left(btrim(coalesce(p_title, '')), 180),
    left(btrim(coalesce(p_platform, 'web')), 30)
  ) returning id into out_id;
  return out_id;
end;
$$;

-- Subscription guard for get_position_document_library.
create or replace function public.get_position_document_library(
  p_position_code text,
  p_org_id uuid default null,
  p_subject_codes text[] default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  pos_clean text := lower(btrim(coalesce(p_position_code, '')));
  org_row public.organizations%rowtype;
  mem_row public.school_memberships%rowtype;
  prof_row public.user_profiles%rowtype;
  teacher_subjects text[] := '{}'::text[];
  dir_name text := '';
  dir_phone text := '';
  stu_total integer := 0;
  stu_boys integer := 0;
  stu_girls integer := 0;
  stu_sample jsonb := '[]'::jsonb;
  wk_sample jsonb := '[]'::jsonb;
  cats jsonb := '[]'::jsonb;
  subs jsonb := '[]'::jsonb;
  tpls jsonb := '[]'::jsonb;
  folders jsonb := '[]'::jsonb;
  items jsonb := '[]'::jsonb;
  quota jsonb;
  school_type text := 'all';
  school_shifts text := 'all';
begin
  if not smartmaktab_private.has_personal_subscription(p_org_id) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if p_org_id is not null then
    if not smartmaktab_private.is_developer() and not exists (
      select 1 from public.school_memberships m
      where m.user_id = actor_id and m.organization_id = p_org_id and m.account_active = true
    ) then
      raise exception 'organization access denied' using errcode = '42501';
    end if;
    select * into org_row from public.organizations where id = p_org_id;
    select * into mem_row from public.school_memberships where user_id = actor_id and organization_id = p_org_id;
  end if;

  select * into prof_row from public.user_profiles where user_id = actor_id;

  school_type := coalesce(nullif(prof_row.profile_details ->> 'institutionType', ''), 'all');
  school_shifts := coalesce(nullif(prof_row.profile_details ->> 'institutionShifts', ''), 'all');

  if p_subject_codes is not null then
    select coalesce(array_agg(distinct lower(btrim(val)) order by lower(btrim(val))), '{}'::text[])
    into teacher_subjects
    from unnest(p_subject_codes) as val
    where val is not null and btrim(val) <> '';
  else
    select coalesce(array_agg(distinct lower(btrim(s)) order by lower(btrim(s))), '{}'::text[])
    into teacher_subjects
    from (
      select jsonb_array_elements_text(
        case when jsonb_typeof(mem_row.position_profiles #> '{school-teacher,teacherSubjects}') = 'array'
             then mem_row.position_profiles #> '{school-teacher,teacherSubjects}'
             else '[]'::jsonb end
      ) as s
      union
      select elem ->> 'subject'
      from jsonb_array_elements(
        case when jsonb_typeof(mem_row.position_profiles #> '{school-teacher,teacherTeaching}') = 'array'
             then mem_row.position_profiles #> '{school-teacher,teacherTeaching}'
             else '[]'::jsonb end
      ) as elem
      union
      select jsonb_array_elements_text(
        case when jsonb_typeof(prof_row.profile_details -> 'teacherSubjects') = 'array'
             then prof_row.profile_details -> 'teacherSubjects'
             else '[]'::jsonb end
      )
      union
      select elem ->> 'subject'
      from jsonb_array_elements(
        case when jsonb_typeof(prof_row.profile_details -> 'teacherTeaching') = 'array'
             then prof_row.profile_details -> 'teacherTeaching'
             else '[]'::jsonb end
      ) as elem
    ) raw_subs
    where s is not null and btrim(s) <> '';
  end if;

  if org_row.id is not null then
    select
      coalesce(nullif(up.full_name, ''), ''),
      coalesce(up.profile_details ->> 'phone', '')
    into dir_name, dir_phone
    from public.school_memberships dm
    left join public.user_profiles up on up.user_id = dm.user_id
    where dm.organization_id = org_row.id
      and dm.account_active = true
      and (dm.primary_position = 'school-director' or 'school-director' = any(dm.extra_positions) or dm.role = 'director')
    order by (dm.verification_status = 'verified') desc, (dm.primary_position = 'school-director') desc, dm.created_at asc
    limit 1;

    select
      count(*)::integer,
      count(*) filter (where s.gender = 'male')::integer,
      count(*) filter (where s.gender = 'female')::integer
    into stu_total, stu_boys, stu_girls
    from public.school_students s
    where s.organization_id = org_row.id and s.deleted_at is null and s.status = 'active';

    select coalesce(jsonb_agg(jsonb_build_object(
      'full_name', s.full_name,
      'class_code', s.class_code,
      'birth_year', s.birth_year,
      'gender', s.gender
    ) order by s.class_code, s.full_name), '[]'::jsonb)
    into stu_sample
    from (
      select full_name, class_code, birth_year, gender
      from public.school_students
      where organization_id = org_row.id and deleted_at is null and status = 'active'
      order by class_code, full_name
      limit 120
    ) s;

    select coalesce(jsonb_agg(jsonb_build_object(
      'teacher_name', w.teacher_name,
      'subject', w.subject,
      'weekly_hours', w.weekly_hours,
      'category', w.category
    ) order by w.teacher_name), '[]'::jsonb)
    into wk_sample
    from (
      select teacher_name, subject, weekly_hours, category
      from public.teacher_workloads
      where organization_id = org_row.id
      order by teacher_name
      limit 80
    ) w;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id,
    'category_id', t.category_id,
    'subcategory_id', t.subcategory_id,
    'position_codes', t.position_codes,
    'target_subjects', coalesce(t.target_subjects, '{}'::text[]),
    'title_tg', t.title_tg,
    'title_ru', t.title_ru,
    'description_tg', t.description_tg,
    'page_orientation', t.page_orientation,
    'page_margins_mm', t.page_margins_mm,
    'lang', t.lang,
    'school_type_filter', t.school_type_filter,
    'shift_filter', t.shift_filter,
    'edit_mode', t.edit_mode,
    'strict_native_only', t.strict_native_only,
    'version', t.version,
    'doc_format', t.doc_format,
    'storage_path', t.storage_path,
    'pdf_storage_path', t.pdf_storage_path,
    'pdf_size_bytes', t.pdf_size_bytes,
    'content_json', t.content_json,
    'sort_order', t.sort_order
  ) order by t.sort_order, t.created_at), '[]'::jsonb)
  into tpls
  from public.document_templates t
  join public.document_subcategories s on s.id = t.subcategory_id
  join public.document_categories c on c.id = s.category_id
  where t.status = 'published'
    and s.is_active = true
    and c.is_active = true
    and (
      pos_clean = ''
      or (array_length(t.position_codes, 1) is not null and pos_clean = any(t.position_codes))
      or (array_length(t.position_codes, 1) is null and pos_clean = any(c.position_codes))
    )
    and (
      pos_clean <> 'school-teacher'
      or (
        (coalesce(array_length(c.target_subjects, 1), 0) = 0 or (coalesce(array_length(teacher_subjects, 1), 0) > 0 and c.target_subjects && teacher_subjects))
        and (coalesce(array_length(s.target_subjects, 1), 0) = 0 or (coalesce(array_length(teacher_subjects, 1), 0) > 0 and s.target_subjects && teacher_subjects))
        and (coalesce(array_length(t.target_subjects, 1), 0) = 0 or (coalesce(array_length(teacher_subjects, 1), 0) > 0 and t.target_subjects && teacher_subjects))
      )
    )
    and (t.school_type_filter = 'all' or school_type = 'all' or lower(t.school_type_filter) = lower(school_type))
    and (t.shift_filter = 'all' or school_shifts = 'all' or t.shift_filter = school_shifts);

  -- Only return non-empty categories matching teacher_subjects when pos_clean = 'school-teacher'
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'position_codes', c.position_codes,
    'target_subjects', coalesce(c.target_subjects, '{}'::text[]),
    'title_tg', c.title_tg,
    'title_ru', c.title_ru,
    'icon', c.icon,
    'sort_order', c.sort_order
  ) order by c.sort_order, c.created_at), '[]'::jsonb)
  into cats
  from public.document_categories c
  where c.is_active = true
    and (
      (
        pos_clean <> 'school-teacher'
        and (
          pos_clean = ''
          or pos_clean = any(c.position_codes)
          or exists (
            select 1 from public.document_templates t2
            where t2.category_id = c.id
              and t2.status = 'published'
              and pos_clean = any(t2.position_codes)
          )
        )
      )
      or (
        pos_clean = 'school-teacher'
        and (coalesce(array_length(c.target_subjects, 1), 0) = 0 or (coalesce(array_length(teacher_subjects, 1), 0) > 0 and c.target_subjects && teacher_subjects))
        and exists (
          select 1 from jsonb_array_elements(tpls) tp
          where (tp ->> 'category_id')::uuid = c.id
        )
      )
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'category_id', s.category_id,
    'target_subjects', coalesce(s.target_subjects, '{}'::text[]),
    'title_tg', s.title_tg,
    'title_ru', s.title_ru,
    'sort_order', s.sort_order
  ) order by s.sort_order, s.created_at), '[]'::jsonb)
  into subs
  from public.document_subcategories s
  join public.document_categories c on c.id = s.category_id
  where s.is_active = true
    and c.is_active = true
    and (
      (
        pos_clean <> 'school-teacher'
        and (
          pos_clean = ''
          or pos_clean = any(c.position_codes)
          or exists (
            select 1 from public.document_templates t2
            where t2.subcategory_id = s.id
              and t2.status = 'published'
              and pos_clean = any(t2.position_codes)
          )
        )
      )
      or (
        pos_clean = 'school-teacher'
        and (coalesce(array_length(c.target_subjects, 1), 0) = 0 or (coalesce(array_length(teacher_subjects, 1), 0) > 0 and c.target_subjects && teacher_subjects))
        and (coalesce(array_length(s.target_subjects, 1), 0) = 0 or (coalesce(array_length(teacher_subjects, 1), 0) > 0 and s.target_subjects && teacher_subjects))
        and exists (
          select 1 from jsonb_array_elements(tpls) tp
          where (tp ->> 'subcategory_id')::uuid = s.id
        )
      )
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', f.id,
    'name', f.name,
    'sort_order', f.sort_order,
    'created_at', f.created_at
  ) order by f.sort_order, f.created_at), '[]'::jsonb)
  into folders
  from public.user_document_folders f
  where f.user_id = actor_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id,
    'template_id', i.template_id,
    'folder_id', i.folder_id,
    'is_favorite', i.is_favorite,
    'custom_title', i.custom_title,
    'has_draft', i.has_draft,
    'draft_storage_path', i.draft_storage_path,
    'draft_gzip_b64', i.draft_gzip_b64,
    'draft_size_bytes', i.draft_size_bytes,
    'updated_at', i.updated_at
  ) order by i.updated_at desc), '[]'::jsonb)
  into items
  from public.user_document_items i
  where i.user_id = actor_id;

  quota := smartmaktab_private.user_document_quota(actor_id);

  return jsonb_build_object(
    'categories', cats,
    'subcategories', subs,
    'templates', tpls,
    'folders', folders,
    'items', items,
    'quota', quota,
    'teacher_subjects', to_jsonb(teacher_subjects),
    'autofill', jsonb_build_object(
      'organization', case when org_row.id is not null then jsonb_build_object(
        'id', org_row.id,
        'name', org_row.name,
        'kind', org_row.kind,
        'authority_tier', org_row.authority_tier,
        'region_name', org_row.region_name,
        'district_name', org_row.district_name,
        'jamoat_name', org_row.jamoat_name,
        'village_name', org_row.village_name,
        'school_code', org_row.school_code
      ) else '{}'::jsonb end,
      'director', jsonb_build_object(
        'full_name', dir_name,
        'phone', dir_phone
      ),
      'user', jsonb_build_object(
        'full_name', coalesce(prof_row.full_name, ''),
        'login_name', coalesce(prof_row.login_name, ''),
        'primary_position', coalesce(mem_row.primary_position, pos_clean),
        'profile_details', coalesce(prof_row.profile_details, '{}'::jsonb),
        'position_profiles', coalesce(mem_row.position_profiles, '{}'::jsonb)
      ),
      'stats', jsonb_build_object(
        'students_total', stu_total,
        'students_boys', stu_boys,
        'students_girls', stu_girls
      ),
      'students', stu_sample,
      'workloads', wk_sample
    )
  );
end;
$$;

-- Subscription guard for get_aliya_school_context.
create or replace function public.get_aliya_school_context(
  p_org_id uuid,
  p_active_position text default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  is_dev boolean := smartmaktab_private.is_developer();
  org_row public.organizations%rowtype;
  mem_row public.school_memberships%rowtype;
  has_mem boolean := false;
  prof_row public.user_profiles%rowtype;
  lic_row public.school_licenses%rowtype;
  has_lic boolean := false;
  now_ts timestamptz := now();
  lic_allowed boolean := true;
  personal_sub_active boolean := false;
  req_pos text := nullif(lower(btrim(coalesce(p_active_position, ''))), '');
  eff_pos text;
  v_scope text;
  v_school jsonb;
  v_self jsonb;
  v_my_workloads jsonb := '[]'::jsonb;
  v_staff_workloads jsonb := null;
  v_payroll jsonb := null;
  v_staff_directory jsonb := null;
  v_grades_summary jsonb := null;
  v_authority_schools jsonb := null;
  v_pay_cfg public.accountant_payroll_configs%rowtype;
  has_pay_cfg boolean := false;
  v_base_rate numeric := 1800;
  v_cat_bonus jsonb := '{"higher":20,"first":15,"second":10,"none":0}'::jsonb;
  v_cls_bonus numeric := 180;
  v_nb_bonus numeric := 120;
  v_inc_tax numeric := 13;
  v_soc_tax numeric := 1;
begin
  if not smartmaktab_private.has_personal_subscription(p_org_id) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_org_id is null then
    raise exception 'organization required' using errcode = '22023';
  end if;

  select * into org_row from public.organizations where id = p_org_id;
  if not found then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  select * into mem_row
  from public.school_memberships
  where user_id = actor_id and organization_id = p_org_id;
  has_mem := found;

  if not is_dev and not has_mem then
    if not smartmaktab_private.can_read_org(p_org_id) then
      raise exception 'organization access denied' using errcode = '42501';
    end if;
  end if;

  select * into prof_row from public.user_profiles where user_id = actor_id;

  -- Check active account & verification & Aliya purchase flag
  if not is_dev then
    if not has_mem or mem_row.account_active = false then
      return jsonb_build_object(
        'allowed', false,
        'reason', 'account_disabled',
        'aliya_price_tjs', 30
      );
    end if;

    if coalesce(mem_row.verification_status, 'unverified') <> 'verified' then
      return jsonb_build_object(
        'allowed', false,
        'reason', 'account_not_verified',
        'verification_status', coalesce(mem_row.verification_status, 'unverified'),
        'aliya_price_tjs', 30
      );
    end if;

    personal_sub_active := (
      mem_row.subscription_status in ('trial','active')
      and mem_row.subscription_expires_at is not null
      and mem_row.subscription_expires_at > now_ts
    );

    select * into lic_row from public.school_licenses where organization_id = p_org_id;
    has_lic := found;
    if has_lic then
      lic_allowed := (
        lic_row.status <> 'suspended'
        and (
          personal_sub_active
          or (now_ts <= lic_row.expires_at and lic_row.status in ('trial','active'))
          or (now_ts <= (lic_row.expires_at + make_interval(days => lic_row.grace_days)) and lic_row.status <> 'expired')
        )
      );
      if not lic_allowed then
        return jsonb_build_object(
          'allowed', false,
          'reason', 'license_inactive',
          'aliya_price_tjs', 30
        );
      end if;
    end if;

    if not coalesce(mem_row.aliya_enabled, false)
       or (mem_row.aliya_expires_at is not null and mem_row.aliya_expires_at < now_ts) then
      return jsonb_build_object(
        'allowed', false,
        'reason', 'aliya_not_purchased',
        'aliya_price_tjs', 30
      );
    end if;
  end if;

  -- Resolve effective position safely: never allow escalating to an unassigned position
  if is_dev then
    eff_pos := coalesce(req_pos, mem_row.primary_position, case when org_row.kind = 'education_authority' then 'office-head' else 'school-director' end);
  elsif req_pos is not null and (
    req_pos = coalesce(mem_row.primary_position, '')
    or req_pos = any(coalesce(mem_row.extra_positions, '{}'::text[]))
  ) then
    eff_pos := req_pos;
  else
    eff_pos := coalesce(mem_row.primary_position, case when mem_row.role = 'director' then 'school-director' else 'school-teacher' end);
  end if;

  -- Map position to strict access scope
  if org_row.kind = 'education_authority' or eff_pos like 'office-%' or eff_pos like 'raesat-%' then
    v_scope := 'authority';
  elsif eff_pos = 'school-director' or (is_dev and req_pos is null and coalesce(mem_row.role, '') in ('director','school_admin')) then
    v_scope := 'director';
  elsif eff_pos = 'school-accountant' then
    v_scope := 'accountant';
  elsif eff_pos in (
    'school-academic-deputy',
    'school-primary-deputy',
    'school-education-quality',
    'school-five-method-groups',
    'school-upper-class-method-group',
    'school-lower-class-method-group'
  ) then
    v_scope := 'academic_deputy';
  else
    v_scope := 'teacher';
  end if;

  -- General non-sensitive school overview (visible to all verified members of the school)
  if org_row.kind = 'school' then
    with active_stu as (
      select class_code, gender
      from public.school_students
      where organization_id = p_org_id
        and deleted_at is null
        and status = 'active'
    ),
    cls_agg as (
      select upper(class_code) as class_code,
             count(*)::integer as total,
             count(*) filter (where gender = 'male')::integer as boys,
             count(*) filter (where gender = 'female')::integer as girls
      from active_stu
      group by upper(class_code)
      order by upper(class_code)
    ),
    staff_counts as (
      select count(*) filter (where account_active = true)::integer as active_accounts,
             count(*) filter (
               where account_active = true and (
                 primary_position in ('school-teacher','school-class-teacher','school-primary-deputy','school-academic-deputy','school-director','school-education-quality','school-five-method-groups','school-upper-class-method-group','school-lower-class-method-group','school-subject-room-head')
                 or role in ('teacher','director','deputy')
               )
             )::integer as pedagogues_count
      from public.school_memberships
      where organization_id = p_org_id
    )
    select jsonb_build_object(
      'id', org_row.id,
      'name', org_row.name,
      'kind', org_row.kind,
      'school_code', org_row.school_code,
      'region_name', org_row.region_name,
      'district_name', org_row.district_name,
      'jamoat_name', org_row.jamoat_name,
      'village_name', org_row.village_name,
      'total_students', coalesce((select count(*)::integer from active_stu), 0),
      'total_boys', coalesce((select count(*)::integer from active_stu where gender = 'male'), 0),
      'total_girls', coalesce((select count(*)::integer from active_stu where gender = 'female'), 0),
      'classes_count', coalesce((select count(*)::integer from cls_agg), 0),
      'classes_summary', coalesce((select jsonb_agg(jsonb_build_object('class_code', class_code, 'total', total, 'boys', boys, 'girls', girls)) from cls_agg), '[]'::jsonb),
      'total_staff_count', coalesce((select active_accounts from staff_counts), 0),
      'active_teachers_count', greatest(
        coalesce((select pedagogues_count from staff_counts), 0),
        coalesce((select count(distinct lower(btrim(teacher_name)))::integer from public.teacher_workloads where organization_id = p_org_id), 0)
      )
    ) into v_school;
  else
    select jsonb_build_object(
      'id', org_row.id,
      'name', org_row.name,
      'kind', org_row.kind,
      'authority_tier', org_row.authority_tier,
      'region_name', org_row.region_name,
      'district_name', org_row.district_name
    ) into v_school;
  end if;

  -- Caller's own workload records only
  if org_row.kind = 'school' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'teacher_name', tw.teacher_name,
      'subject', tw.subject,
      'weekly_hours', tw.weekly_hours,
      'class_codes', tw.class_codes,
      'category', tw.category,
      'attestation_year', tw.attestation_year,
      'class_leadership', tw.class_leadership,
      'notebook_check', tw.notebook_check
    ) order by tw.subject, tw.id), '[]'::jsonb)
    into v_my_workloads
    from public.teacher_workloads tw
    where tw.organization_id = p_org_id
      and (
        tw.user_id = actor_id
        or (
          nullif(btrim(coalesce(prof_row.full_name, '')), '') is not null
          and lower(btrim(tw.teacher_name)) = lower(btrim(prof_row.full_name))
        )
      );
  end if;

  v_self := jsonb_build_object(
    'full_name', coalesce(nullif(prof_row.full_name, ''), nullif(prof_row.login_name, ''), ''),
    'login_name', coalesce(prof_row.login_name, ''),
    'primary_position', coalesce(mem_row.primary_position, eff_pos),
    'active_position', eff_pos,
    'extra_positions', coalesce(mem_row.extra_positions, '{}'::text[]),
    'my_workloads', coalesce(v_my_workloads, '[]'::jsonb)
  );

  -- Role-restricted sensitive blocks:
  -- 1) Director & Accountant: payroll config + calculated salaries per teacher workload
  if org_row.kind = 'school' and v_scope in ('director', 'accountant') then
    select * into v_pay_cfg
    from public.accountant_payroll_configs
    where organization_id = p_org_id;
    has_pay_cfg := found;

    if has_pay_cfg then
      v_base_rate := coalesce(v_pay_cfg.base_rate_18h_tjs, 1800);
      v_cat_bonus := coalesce(v_pay_cfg.category_bonus_pct, '{"higher":20,"first":15,"second":10,"none":0}'::jsonb);
      v_cls_bonus := coalesce(v_pay_cfg.class_leadership_tjs, 180);
      v_nb_bonus := coalesce(v_pay_cfg.notebook_check_tjs, 120);
      v_inc_tax := coalesce(v_pay_cfg.income_tax_pct, 13);
      v_soc_tax := coalesce(v_pay_cfg.social_tax_pct, 1);
    end if;

    v_payroll := jsonb_build_object(
      'base_rate_18h_tjs', v_base_rate,
      'category_bonus_pct', v_cat_bonus,
      'class_leadership_tjs', v_cls_bonus,
      'notebook_check_tjs', v_nb_bonus,
      'income_tax_pct', v_inc_tax,
      'social_tax_pct', v_soc_tax
    );

    with calc as (
      select
        tw.teacher_name,
        tw.subject,
        tw.weekly_hours,
        tw.class_codes,
        tw.category,
        tw.attestation_year,
        tw.class_leadership,
        tw.notebook_check,
        round((v_base_rate * (tw.weekly_hours / 18.0)), 2) as base_salary_tjs,
        coalesce((v_cat_bonus ->> tw.category)::numeric, 0) as cat_pct,
        case when tw.class_leadership then v_cls_bonus else 0 end as cls_tjs,
        case when tw.notebook_check then v_nb_bonus else 0 end as nb_tjs
      from public.teacher_workloads tw
      where tw.organization_id = p_org_id
    ),
    final_rows as (
      select *,
        round(base_salary_tjs * (cat_pct / 100.0), 2) as cat_bonus_tjs,
        round(base_salary_tjs + (base_salary_tjs * (cat_pct / 100.0)) + cls_tjs + nb_tjs, 2) as gross_tjs
      from calc
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'teacher_name', teacher_name,
      'subject', subject,
      'weekly_hours', weekly_hours,
      'class_codes', class_codes,
      'category', category,
      'attestation_year', attestation_year,
      'class_leadership', class_leadership,
      'notebook_check', notebook_check,
      'base_salary_tjs', base_salary_tjs,
      'category_bonus_tjs', cat_bonus_tjs,
      'class_leadership_tjs', cls_tjs,
      'notebook_check_tjs', nb_tjs,
      'gross_tjs', gross_tjs,
      'net_tjs', round(gross_tjs * (1.0 - ((v_inc_tax + v_soc_tax) / 100.0)), 2)
    ) order by teacher_name, subject), '[]'::jsonb)
    into v_staff_workloads
    from final_rows;
  elsif org_row.kind = 'school' and v_scope = 'academic_deputy' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'teacher_name', tw.teacher_name,
      'subject', tw.subject,
      'weekly_hours', tw.weekly_hours,
      'class_codes', tw.class_codes,
      'category', tw.category,
      'attestation_year', tw.attestation_year,
      'class_leadership', tw.class_leadership,
      'notebook_check', tw.notebook_check
    ) order by tw.teacher_name, tw.subject), '[]'::jsonb)
    into v_staff_workloads
    from public.teacher_workloads tw
    where tw.organization_id = p_org_id;
  end if;

  -- 2) Staff directory: director / academic_deputy / accountant only
  if org_row.kind = 'school' and v_scope in ('director', 'accountant', 'academic_deputy') then
    select coalesce(jsonb_agg(jsonb_build_object(
      'full_name', coalesce(nullif(up.full_name, ''), nullif(up.login_name, ''), ''),
      'primary_position', m.primary_position,
      'extra_positions', m.extra_positions,
      'account_active', m.account_active
    ) order by coalesce(up.full_name, up.login_name, '')), '[]'::jsonb)
    into v_staff_directory
    from public.school_memberships m
    left join public.user_profiles up on up.user_id = m.user_id
    where m.organization_id = p_org_id
      and m.account_active = true;
  end if;

  -- 3) Grades summary: director & academic_deputy only
  if org_row.kind = 'school' and v_scope in ('director', 'academic_deputy') then
    with g as (
      select year_start, period, upper(class_code) as class_code,
             count(*)::integer as entries,
             round(avg(grade), 2) as avg_grade,
             count(*) filter (where grade >= 4)::integer as quality_count,
             sum(absent_hours)::integer as total_absent_hours
      from public.quarter_grades
      where organization_id = p_org_id and grade is not null
      group by year_start, period, upper(class_code)
      order by year_start desc, period, upper(class_code)
      limit 120
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'year_start', year_start,
      'period', period,
      'class_code', class_code,
      'entries', entries,
      'avg_grade', avg_grade,
      'quality_pct', case when entries > 0 then round((quality_count::numeric / entries::numeric) * 100.0, 1) else 0 end,
      'total_absent_hours', total_absent_hours
    )), '[]'::jsonb)
    into v_grades_summary
    from g;
  end if;

  -- 4) Education authority overview (aggregate school counts only)
  if v_scope = 'authority' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id,
      'name', o.name,
      'district_name', o.district_name,
      'students_count', (select count(*)::integer from public.school_students ss where ss.organization_id = o.id and ss.deleted_at is null and ss.status = 'active'),
      'staff_count', (select count(*)::integer from public.school_memberships sm where sm.organization_id = o.id and sm.account_active = true)
    ) order by o.name), '[]'::jsonb)
    into v_authority_schools
    from public.organizations o
    where o.kind = 'school'
      and smartmaktab_private.can_read_org(o.id);
  end if;

  return jsonb_build_object(
    'allowed', true,
    'scope', v_scope,
    'active_position', eff_pos,
    'school', v_school,
    'self', v_self,
    'staff_workloads', v_staff_workloads,
    'payroll', v_payroll,
    'staff_directory', v_staff_directory,
    'grades_summary', v_grades_summary,
    'authority_schools', v_authority_schools
  );
end;
$$;

-- Storage is a separate RLS surface. Do not let a cached object URL bypass the
-- subscription check; other buckets (including payment/receipt flows) are untouched.
do $$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists subscription_document_storage on storage.objects';
    execute $policy$
      create policy subscription_document_storage on storage.objects
      as restrictive for all to authenticated
      using (bucket_id not in ('doc-templates-private','doc-drafts-private')
        or smartmaktab_private.has_personal_subscription(null))
      with check (bucket_id not in ('doc-templates-private','doc-drafts-private')
        or smartmaktab_private.has_personal_subscription(null))
    $policy$;
  end if;
end;
$$;

-- Subscription guard for territory_summary.
create or replace function public.territory_summary(p_authority uuid, p_year integer, p_period text)
returns table(schools bigint, enrolled bigint, assessed bigint, passed bigint, quality bigint)
language plpgsql stable security definer set search_path = '' set row_security = off as $$
begin
  if not smartmaktab_private.has_personal_subscription(p_authority) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if auth.uid() is null
     or not exists (
       select 1 from public.school_memberships m
       where m.organization_id = p_authority
         and m.account_active = true
         and m.verification_status = 'verified'
         and m.role in ('authority_viewer','maorif')
         and m.user_id = (select auth.uid())
     )
     or not exists (
       select 1 from smartmaktab_private.summary_scope s
       where s.authority_id = p_authority and s.level = 'raesat'
     ) then
    raise exception 'territory access denied' using errcode = '42501';
  end if;
  return query
  select count(*), sum(t.enrolled), sum(t.assessed), sum(t.passed), sum(t.quality)
  from public.school_summary_revisions t
  join smartmaktab_private.summary_scope s on s.school_id = t.organization_id and s.level = 'raesat'
  where s.authority_id = p_authority and t.year_start = p_year and t.period = p_period and t.status = 'approved';
end;
$$;

-- Subscription guard for upsert_my_position_profiles.
create or replace function public.upsert_my_position_profiles(
  p_org_id uuid,
  p_full_name text default null,
  p_profile_details jsonb default '{}'::jsonb,
  p_position_profiles jsonb default '{}'::jsonb,
  p_custom_method_name text default ''
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  cleaned_name text := left(btrim(coalesce(p_full_name, '')), 120);
  cleaned_method text := left(btrim(coalesce(p_custom_method_name, '')), 120);
begin
  if not smartmaktab_private.has_personal_subscription(p_org_id) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  update public.user_profiles
  set full_name = case when cleaned_name <> '' then cleaned_name else full_name end,
      profile_details = coalesce(p_profile_details, '{}'::jsonb)
  where user_id = actor_id;

  if p_org_id is not null then
    update public.school_memberships
    set position_profiles = coalesce(p_position_profiles, '{}'::jsonb),
        custom_method_name = case when cleaned_method <> '' then cleaned_method else custom_method_name end
    where user_id = actor_id and organization_id = p_org_id;
  end if;

  return jsonb_build_object('saved', true);
end;
$$;

-- Subscription guard for upsert_my_profile.
create or replace function public.upsert_my_profile(p_full_name text, p_preferred_lang text default 'tg')
returns jsonb language plpgsql security definer set search_path = '' set row_security = off as $$
declare
  actor_id uuid := auth.uid();
  cleaned_name text := btrim(coalesce(p_full_name, ''));
begin
  if not smartmaktab_private.has_personal_subscription(null) then
    raise exception 'personal subscription required' using errcode = '42501';
  end if;
  if actor_id is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if length(cleaned_name) > 160 or p_preferred_lang not in ('tg','ru') then
    raise exception 'invalid profile' using errcode = '22023';
  end if;
  insert into public.user_profiles (user_id, full_name, preferred_lang)
  values (actor_id, cleaned_name, p_preferred_lang)
  on conflict (user_id) do update
    set full_name = excluded.full_name, preferred_lang = excluded.preferred_lang, updated_at = now();
  return jsonb_build_object('user_id', actor_id, 'full_name', cleaned_name, 'preferred_lang', p_preferred_lang);
end;
$$;

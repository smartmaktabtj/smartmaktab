-- Full cascading user account purge (for admin user deletion & user self-deletion)
-- plus resilient admin_assign_membership defaults (non-null expiry for new rows and automatic max_extra_positions sync).

create or replace function public.admin_assign_membership(
  p_user_id uuid,
  p_org_id uuid,
  p_role text,
  p_primary_position text default null,
  p_extra_positions text[] default '{}'::text[],
  p_max_extra_positions integer default 0,
  p_max_devices integer default 2,
  p_account_active boolean default true,
  p_aliya_enabled boolean default false,
  p_custom_method_name text default '',
  p_grant_days integer default null,
  p_storage_pack_count integer default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  pos_clean text := nullif(lower(btrim(coalesce(p_primary_position, ''))), '');
  pos_row public.role_tariffs%rowtype;
  extras_clean text[];
  max_ext integer := greatest(0, least(19, coalesce(p_max_extra_positions, 0)));
  max_dev integer := greatest(1, least(40, coalesce(p_max_devices, 2)));
  resolved_role text := p_role;
  org_reg text := null;
  now_ts timestamptz := now();
  grant_days_clean integer := case
    when p_grant_days is null then null
    else greatest(0, least(3650, p_grant_days))
  end;
  storage_packs_clean integer := case
    when p_storage_pack_count is null then null
    else greatest(0, least(20, p_storage_pack_count))
  end;
  next_sub_status text;
  next_sub_months integer;
  next_sub_exp timestamptz;
  next_aliya_exp timestamptz;
  next_pack_count integer;
  next_pack_exp timestamptz;
  existing_mem public.school_memberships%rowtype;
  has_existing boolean := false;
  output uuid;
begin
  select o.region_name into org_reg from public.organizations o where o.id = p_org_id;
  if org_reg is null and not exists (select 1 from public.organizations o where o.id = p_org_id) then
    raise exception 'organization not found' using errcode = '22023';
  end if;

  if not smartmaktab_private.has_admin_permission('roles', org_reg) then
    raise exception 'super_admin required' using errcode = '42501';
  end if;

  if not smartmaktab_private.is_developer() and (
    exists (select 1 from smartmaktab_private.platform_developers d where d.user_id = p_user_id)
    or exists (select 1 from public.admin_managers am where am.user_id = p_user_id)
  ) then
    raise exception 'cannot_modify_privileged_account' using errcode = '42501';
  end if;

  if p_user_id is null or p_org_id is null or resolved_role not in ('school_admin','director','deputy','staff','teacher','authority_viewer','maorif') then
    raise exception 'invalid membership' using errcode = '22023';
  end if;
  if max_dev < 1 or max_dev > 40 then
    raise exception 'invalid position or device quota' using errcode = '22023';
  end if;

  if pos_clean is not null then
    select * into pos_row from public.role_tariffs where position_code = pos_clean;
    if not found then
      raise exception 'unknown primary position' using errcode = '22023';
    end if;
    if not pos_row.can_receive_login then
      raise exception 'position_login_disabled' using errcode = '22023';
    end if;
    if resolved_role is null or resolved_role = '' then
      resolved_role := pos_row.access_role;
    end if;
  end if;

  select coalesce(array_agg(distinct val order by val), '{}'::text[])
  into extras_clean
  from unnest(coalesce(p_extra_positions, '{}'::text[])) as val
  where val is not null and btrim(val) <> '' and (pos_clean is null or val <> pos_clean)
    and exists (select 1 from public.role_tariffs rt where rt.position_code = val);

  max_ext := least(19, greatest(max_ext, coalesce(array_length(extras_clean, 1), 0)));

  select * into existing_mem
  from public.school_memberships
  where user_id = p_user_id and organization_id = p_org_id;
  has_existing := found;

  if grant_days_clean is null then
    if has_existing then
      next_sub_status := coalesce(existing_mem.subscription_status, 'trial');
      next_sub_months := least(24, greatest(1, coalesce(existing_mem.subscription_months, 1)));
      next_sub_exp := coalesce(
        existing_mem.subscription_expires_at,
        case when next_sub_status in ('trial', 'active') then now_ts + interval '30 days' else null end
      );
    else
      -- New membership created without explicit p_grant_days gets a 30-day active trial window
      next_sub_status := 'trial';
      next_sub_months := 1;
      next_sub_exp := now_ts + interval '30 days';
    end if;
  elsif grant_days_clean = 0 then
    next_sub_status := 'expired';
    next_sub_months := 1;
    next_sub_exp := now_ts - interval '1 second';
  else
    next_sub_status := 'active';
    next_sub_months := least(24, greatest(1, ceil(grant_days_clean / 30.0)::integer));
    next_sub_exp := now_ts + make_interval(days => grant_days_clean);
  end if;

  if coalesce(p_aliya_enabled, false) then
    if grant_days_clean is not null and grant_days_clean > 0 then
      next_aliya_exp := now_ts + make_interval(days => grant_days_clean);
    elsif has_existing and existing_mem.aliya_expires_at is not null and existing_mem.aliya_expires_at > now_ts then
      next_aliya_exp := existing_mem.aliya_expires_at;
    else
      next_aliya_exp := coalesce(next_sub_exp, now_ts + interval '365 days');
    end if;
  else
    next_aliya_exp := null;
  end if;

  if storage_packs_clean is null then
    next_pack_count := case when has_existing then existing_mem.storage_pack_count else 0 end;
    next_pack_exp := case when has_existing then existing_mem.storage_pack_expires_at else null end;
  elsif storage_packs_clean = 0 then
    next_pack_count := 0;
    next_pack_exp := null;
  else
    next_pack_count := storage_packs_clean;
    next_pack_exp := now_ts + make_interval(days => coalesce(nullif(coalesce(grant_days_clean, 0), 0), 365));
  end if;

  insert into public.school_memberships (
    user_id, organization_id, role, primary_position, extra_positions,
    max_extra_positions, max_devices, account_active, aliya_enabled, aliya_expires_at,
    custom_method_name, verification_status, verified_by, verified_at,
    subscription_status, subscription_months, subscription_expires_at,
    storage_pack_count, storage_pack_expires_at
  ) values (
    p_user_id, p_org_id, resolved_role, pos_clean, extras_clean,
    max_ext, max_dev, coalesce(p_account_active, true),
    coalesce(p_aliya_enabled, false), next_aliya_exp,
    left(btrim(coalesce(p_custom_method_name, '')), 120),
    'verified', actor_id, now_ts,
    next_sub_status, next_sub_months, next_sub_exp,
    next_pack_count, next_pack_exp
  )
  on conflict (user_id, organization_id) do update
    set role = excluded.role,
        primary_position = excluded.primary_position,
        extra_positions = excluded.extra_positions,
        max_extra_positions = excluded.max_extra_positions,
        max_devices = excluded.max_devices,
        account_active = excluded.account_active,
        aliya_enabled = excluded.aliya_enabled,
        aliya_expires_at = excluded.aliya_expires_at,
        custom_method_name = case
          when excluded.custom_method_name <> '' then excluded.custom_method_name
          else public.school_memberships.custom_method_name
        end,
        verification_status = 'verified',
        verified_by = actor_id,
        verified_at = now_ts,
        subscription_status = excluded.subscription_status,
        subscription_months = excluded.subscription_months,
        subscription_expires_at = excluded.subscription_expires_at,
        storage_pack_count = excluded.storage_pack_count,
        storage_pack_expires_at = excluded.storage_pack_expires_at
  returning id into output;

  delete from public.account_verification_requests
  where user_id = p_user_id and organization_id = p_org_id;

  return output;
end;
$$;

revoke all on function public.admin_assign_membership(
  uuid, uuid, text, text, text[], integer, integer, boolean, boolean, text, integer, integer
) from public, anon;
grant execute on function public.admin_assign_membership(
  uuid, uuid, text, text, text[], integer, integer, boolean, boolean, text, integer, integer
) to authenticated;

create or replace function smartmaktab_private.purge_user_account_data(p_target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  v_draft_paths text[] := array[]::text[];
  v_deleted_ids uuid[] := array[]::uuid[];
begin
  if p_target_user_id is null then
    raise exception 'target_user_id is required' using errcode = '22023';
  end if;

  if exists (
    select 1
    from smartmaktab_private.platform_developers pd
    where pd.user_id = p_target_user_id
  ) then
    raise exception 'cannot_delete_super_admin' using errcode = '42501';
  end if;

  -- Collect private document draft paths so the caller can remove files from Storage
  select coalesce(array_agg(distinct nullif(btrim(udi.draft_storage_path), '')), array[]::text[])
  into v_draft_paths
  from public.user_document_items udi
  where udi.user_id = p_target_user_id
    and nullif(btrim(udi.draft_storage_path), '') is not null;

  -- Collect all primary UUIDs of personal rows to purge their audit_events afterwards
  select coalesce(array_agg(x.id), array[]::uuid[])
  into v_deleted_ids
  from (
    select id from public.school_memberships where user_id = p_target_user_id
    union all
    select id from public.user_device_sessions where user_id = p_target_user_id
    union all
    select id from public.account_verification_requests
    where user_id = p_target_user_id
       or membership_id in (select id from public.school_memberships where user_id = p_target_user_id)
    union all
    select id from public.user_document_folders where user_id = p_target_user_id
    union all
    select id from public.user_document_items where user_id = p_target_user_id
    union all
    select id from public.document_print_audit where user_id = p_target_user_id
    union all
    select id from public.payment_submissions where submitted_by = p_target_user_id
    union all
    select id from public.verification_submissions where submitted_by = p_target_user_id
    union all
    select id from public.teacher_workloads where user_id = p_target_user_id
    union all
    select id from public.student_update_requests where requested_by = p_target_user_id and status = 'pending'
  ) x;

  -- Delete personal user records in dependency order
  delete from public.account_verification_requests
  where user_id = p_target_user_id
     or membership_id in (select id from public.school_memberships where user_id = p_target_user_id);

  delete from public.user_device_sessions where user_id = p_target_user_id;
  delete from public.document_print_audit where user_id = p_target_user_id;
  delete from public.user_document_items where user_id = p_target_user_id;
  delete from public.user_document_folders where user_id = p_target_user_id;
  delete from public.payment_submissions where submitted_by = p_target_user_id;
  delete from public.verification_submissions where submitted_by = p_target_user_id;
  delete from public.teacher_workloads where user_id = p_target_user_id;
  delete from public.student_update_requests where requested_by = p_target_user_id and status = 'pending';
  delete from public.admin_managers where user_id = p_target_user_id;
  delete from public.user_profiles where user_id = p_target_user_id;
  delete from public.school_memberships where user_id = p_target_user_id;
  delete from smartmaktab_private.summary_requests where actor = p_target_user_id;

  -- Nullify shared/school audit-attribution FKs so shared records remain intact and auth.users deletion cannot block
  update public.school_memberships set verified_by = null where verified_by = p_target_user_id;
  update public.school_records set updated_by = null where updated_by = p_target_user_id;
  update public.school_students
  set created_by = case when created_by = p_target_user_id then null else created_by end,
      updated_by = case when updated_by = p_target_user_id then null else updated_by end
  where created_by = p_target_user_id or updated_by = p_target_user_id;
  update public.teacher_workloads set updated_by = null where updated_by = p_target_user_id;
  update public.accountant_payroll_configs set updated_by = null where updated_by = p_target_user_id;
  update public.quarter_grades set updated_by = null where updated_by = p_target_user_id;
  update public.library_loans set created_by = null where created_by = p_target_user_id;
  update public.school_licenses set updated_by = null where updated_by = p_target_user_id;
  update public.payment_submissions set reviewed_by = null where reviewed_by = p_target_user_id;
  update public.subscription_plans set updated_by = null where updated_by = p_target_user_id;
  update public.content_pack_revisions set created_by = null where created_by = p_target_user_id;
  update public.role_tariffs set updated_by = null where updated_by = p_target_user_id;
  update public.verification_submissions
  set director_by = case when director_by = p_target_user_id then null else director_by end,
      maorif_by = case when maorif_by = p_target_user_id then null else maorif_by end
  where director_by = p_target_user_id or maorif_by = p_target_user_id;
  update public.document_categories set created_by = null where created_by = p_target_user_id;
  update public.document_subcategories set created_by = null where created_by = p_target_user_id;
  update public.document_templates set created_by = null where created_by = p_target_user_id;
  update public.admin_managers set created_by = null where created_by = p_target_user_id;
  update public.student_update_requests
  set requested_by = case when requested_by = p_target_user_id then null else requested_by end,
      requested_by_name = case when requested_by = p_target_user_id then '' else requested_by_name end,
      reviewed_by = case when reviewed_by = p_target_user_id then null else reviewed_by end
  where requested_by = p_target_user_id or reviewed_by = p_target_user_id;

  -- Detach storage.objects ownership if Supabase Storage schema exists (skipped cleanly in PGlite unit tests)
  if to_regclass('storage.objects') is not null then
    execute 'update storage.objects set owner = null, owner_id = null where owner = $1 or owner_id = $1::text'
      using p_target_user_id;
  end if;
  if to_regclass('storage.s3_multipart_uploads') is not null then
    execute 'delete from storage.s3_multipart_uploads where owner_id = $1::text'
      using p_target_user_id;
  end if;

  -- Finally purge audit_events after audit triggers on deleted rows have already fired
  delete from public.audit_events
  where actor_id = p_target_user_id
     or record_id = p_target_user_id
     or (coalesce(array_length(v_deleted_ids, 1), 0) > 0 and record_id = any(v_deleted_ids));

  return jsonb_build_object(
    'deleted_user_id', p_target_user_id,
    'draft_storage_paths', to_jsonb(coalesce(v_draft_paths, array[]::text[])),
    'cleared', true
  );
end;
$$;

revoke all on function smartmaktab_private.purge_user_account_data(uuid) from public, anon, authenticated;
grant execute on function smartmaktab_private.purge_user_account_data(uuid) to service_role;

create or replace function public.service_purge_user_account(p_target_user_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
set row_security = off
as $$
  select smartmaktab_private.purge_user_account_data(p_target_user_id);
$$;

revoke all on function public.service_purge_user_account(uuid) from public, anon, authenticated;
grant execute on function public.service_purge_user_account(uuid) to service_role;

-- Allow admin/managers to grant full access (subscription + Aliya + Pro Storage)
-- directly when configuring user roles/permissions without requiring a payment receipt.
-- Also ensures personal active subscriptions work with Aliya school context even if
-- the school-wide license is absent or expired (unless explicitly suspended).

grant select (
  aliya_enabled, aliya_expires_at, storage_pack_count, storage_pack_expires_at,
  subscription_status, subscription_months, subscription_expires_at, verification_status
) on public.school_memberships to authenticated;

drop function if exists public.admin_assign_membership(
  uuid, uuid, text, text, text[], integer, integer, boolean, boolean, text
);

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
) returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  pos_clean text := nullif(lower(btrim(coalesce(p_primary_position, ''))), '');
  pos_row public.role_tariffs%rowtype;
  extras_clean text[];
  max_ext integer := coalesce(p_max_extra_positions, 0);
  max_dev integer := coalesce(p_max_devices, 2);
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
  if not smartmaktab_private.has_admin_permission('roles', org_reg) then
    raise exception 'super_admin required' using errcode = '42501';
  end if;
  -- Managers cannot modify super_admins or other admin managers
  if not smartmaktab_private.is_developer() and (
    exists (select 1 from smartmaktab_private.platform_developers d where d.user_id = p_user_id)
    or exists (select 1 from public.admin_managers am where am.user_id = p_user_id)
  ) then
    raise exception 'cannot_modify_privileged_account' using errcode = '42501';
  end if;
  if p_user_id is null or p_org_id is null or resolved_role not in ('school_admin','director','deputy','staff','teacher','authority_viewer','maorif') then
    raise exception 'invalid membership' using errcode = '22023';
  end if;
  if max_ext < 0 or max_ext > 19 or max_dev < 1 or max_dev > 40 then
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

  if coalesce(array_length(extras_clean, 1), 0) > max_ext then
    raise exception 'extra_positions_exceed_quota' using errcode = '22023';
  end if;

  select * into existing_mem
  from public.school_memberships
  where user_id = p_user_id and organization_id = p_org_id;
  has_existing := found;

  if grant_days_clean is null then
    next_sub_status := case when has_existing then existing_mem.subscription_status else 'active' end;
    next_sub_months := case when has_existing then existing_mem.subscription_months else 1 end;
    next_sub_exp := case when has_existing then existing_mem.subscription_expires_at else null end;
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
      next_aliya_exp := now_ts + interval '365 days';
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
    'verified', auth.uid(), now_ts,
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
        verified_by = auth.uid(),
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
) to authenticated, service_role;

-- Update get_aliya_school_context so personally granted/active subscriptions bypass expired school_licenses (unless suspended)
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

revoke all on function public.get_aliya_school_context(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.get_aliya_school_context(uuid, text) to authenticated;

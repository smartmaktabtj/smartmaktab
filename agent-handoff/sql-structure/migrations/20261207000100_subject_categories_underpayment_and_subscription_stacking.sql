-- =============================================================================
-- Stage 9:
-- 1. Teacher Subject Selection (target_subjects) on Document Categories & Subcategories
--    + strict non-empty category/subcategory filtering in get_position_document_library
-- 2. Partial / Underpayment Balance Tracking (status = 'underpaid', shortfall_amount)
--    + top-up completion when remaining TJS is sent
-- 3. Cumulative Subscription Stacking (early renewal adds to remaining paid/trial days,
--    e.g., 23 days remaining + 1 month = 1 month 23 days) without cross-account leakage
-- 4. Clean User Receipt History (only valid verified / active underpaid balance; never rejected)
--    + Enriched Admin Underpaid Reporting
-- =============================================================================

-- 1. Schema additions on document_categories, document_subcategories & payment_submissions
alter table public.document_categories
  add column if not exists target_subjects text[] not null default '{}'::text[];

create index if not exists document_categories_subjects_gin_idx
  on public.document_categories using gin (target_subjects);

alter table public.document_subcategories
  add column if not exists target_subjects text[] not null default '{}'::text[];

create index if not exists document_subcategories_subjects_gin_idx
  on public.document_subcategories using gin (target_subjects);

alter table public.payment_submissions
  add column if not exists shortfall_amount numeric(12,2) not null default 0;

do $$
declare
  con_rec record;
begin
  for con_rec in
    select c.conname
    from pg_constraint c
    join pg_class rel on rel.oid = c.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'payment_submissions'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%status%pending%verified%'
  loop
    execute format('alter table public.payment_submissions drop constraint if exists %I', con_rec.conname);
  end loop;
end;
$$;

alter table public.payment_submissions
  add constraint payment_submissions_status_check
  check (status in ('pending', 'verified', 'rejected', 'underpaid'));

create index if not exists payment_submissions_underpaid_user_idx
  on public.payment_submissions (submitted_by, organization_id, status)
  where status = 'underpaid';

-- 2. Document Catalog Admin & Library RPCs with Category & Subcategory target_subjects
create or replace function public.admin_list_document_catalog()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  cats jsonb;
  subs jsonb;
  tpls jsonb;
begin
  if not smartmaktab_private.has_admin_permission('documents') then
    raise exception 'super_admin required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'position_codes', c.position_codes,
    'target_subjects', coalesce(c.target_subjects, '{}'::text[]),
    'title_tg', c.title_tg,
    'title_ru', c.title_ru,
    'icon', c.icon,
    'sort_order', c.sort_order,
    'is_active', c.is_active
  ) order by c.sort_order, c.created_at), '[]'::jsonb)
  into cats
  from public.document_categories c;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'category_id', s.category_id,
    'target_subjects', coalesce(s.target_subjects, '{}'::text[]),
    'title_tg', s.title_tg,
    'title_ru', s.title_ru,
    'sort_order', s.sort_order,
    'is_active', s.is_active
  ) order by s.sort_order, s.created_at), '[]'::jsonb)
  into subs
  from public.document_subcategories s;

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
    'status', t.status,
    'sort_order', t.sort_order,
    'version', t.version,
    'doc_format', t.doc_format,
    'storage_path', t.storage_path,
    'pdf_storage_path', t.pdf_storage_path,
    'pdf_size_bytes', t.pdf_size_bytes,
    'content_json', t.content_json,
    'updated_at', t.updated_at
  ) order by t.sort_order, t.created_at), '[]'::jsonb)
  into tpls
  from public.document_templates t;

  return jsonb_build_object(
    'categories', cats,
    'subcategories', subs,
    'templates', tpls
  );
end;
$$;

drop function if exists public.admin_upsert_document_category(uuid, text[], text, text, text, integer, boolean);

create or replace function public.admin_upsert_document_category(
  p_id uuid default null,
  p_position_codes text[] default '{}'::text[],
  p_title_tg text default '',
  p_title_ru text default '',
  p_icon text default 'folder',
  p_sort_order integer default 100,
  p_is_active boolean default true,
  p_target_subjects text[] default '{}'::text[]
) returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  t_tg text := left(btrim(coalesce(p_title_tg, '')), 140);
  t_ru text := left(btrim(coalesce(p_title_ru, '')), 140);
  ico text := left(coalesce(nullif(btrim(p_icon), ''), 'folder'), 24);
  pos_clean text[] := '{}'::text[];
  subj_clean text[] := '{}'::text[];
  out_id uuid;
begin
  if not smartmaktab_private.has_admin_permission('documents') then
    raise exception 'super_admin required' using errcode = '42501';
  end if;
  if t_tg = '' then
    raise exception 'category title required' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct lower(btrim(val)) order by lower(btrim(val))), '{}'::text[])
  into pos_clean
  from unnest(coalesce(p_position_codes, '{}'::text[])) as val
  where val is not null and btrim(val) <> '';

  if array_length(pos_clean, 1) is null then
    raise exception 'at least one position required' using errcode = '22023';
  end if;

  if 'school-teacher' = any(pos_clean) then
    select coalesce(array_agg(distinct lower(btrim(val)) order by lower(btrim(val))), '{}'::text[])
    into subj_clean
    from unnest(coalesce(p_target_subjects, '{}'::text[])) as val
    where val is not null and btrim(val) <> '';
  else
    subj_clean := '{}'::text[];
  end if;

  if p_id is not null and exists (select 1 from public.document_categories where id = p_id) then
    update public.document_categories
    set position_codes = pos_clean,
        target_subjects = subj_clean,
        title_tg = t_tg,
        title_ru = t_ru,
        icon = ico,
        sort_order = coalesce(p_sort_order, 100),
        is_active = coalesce(p_is_active, true),
        updated_at = now()
    where id = p_id
    returning id into out_id;
  else
    insert into public.document_categories (
      position_codes, target_subjects, title_tg, title_ru, icon, sort_order, is_active, created_by
    ) values (
      pos_clean, subj_clean, t_tg, t_ru, ico, coalesce(p_sort_order, 100), coalesce(p_is_active, true), actor_id
    ) returning id into out_id;
  end if;

  return out_id;
end;
$$;

revoke all on function public.admin_upsert_document_category(
  uuid, text[], text, text, text, integer, boolean, text[]
) from public, anon, authenticated, service_role;

grant execute on function public.admin_upsert_document_category(
  uuid, text[], text, text, text, integer, boolean, text[]
) to authenticated;

drop function if exists public.admin_upsert_document_subcategory(uuid, uuid, text, text, integer, boolean);

create or replace function public.admin_upsert_document_subcategory(
  p_id uuid default null,
  p_category_id uuid default null,
  p_title_tg text default '',
  p_title_ru text default '',
  p_sort_order integer default 100,
  p_is_active boolean default true,
  p_target_subjects text[] default '{}'::text[]
) returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  t_tg text := left(btrim(coalesce(p_title_tg, '')), 140);
  t_ru text := left(btrim(coalesce(p_title_ru, '')), 140);
  cat_pos text[] := '{}'::text[];
  subj_clean text[] := '{}'::text[];
  out_id uuid;
begin
  if not smartmaktab_private.has_admin_permission('documents') then
    raise exception 'super_admin required' using errcode = '42501';
  end if;
  if t_tg = '' or p_category_id is null then
    raise exception 'valid category and title required' using errcode = '22023';
  end if;

  select position_codes into cat_pos
  from public.document_categories
  where id = p_category_id;

  if not found then
    raise exception 'valid category and title required' using errcode = '22023';
  end if;

  if 'school-teacher' = any(coalesce(cat_pos, '{}'::text[])) then
    select coalesce(array_agg(distinct lower(btrim(val)) order by lower(btrim(val))), '{}'::text[])
    into subj_clean
    from unnest(coalesce(p_target_subjects, '{}'::text[])) as val
    where val is not null and btrim(val) <> '';
  else
    subj_clean := '{}'::text[];
  end if;

  if p_id is not null and exists (select 1 from public.document_subcategories where id = p_id) then
    update public.document_subcategories
    set category_id = p_category_id,
        target_subjects = subj_clean,
        title_tg = t_tg,
        title_ru = t_ru,
        sort_order = coalesce(p_sort_order, 100),
        is_active = coalesce(p_is_active, true),
        updated_at = now()
    where id = p_id
    returning id into out_id;
  else
    insert into public.document_subcategories (
      category_id, target_subjects, title_tg, title_ru, sort_order, is_active, created_by
    ) values (
      p_category_id, subj_clean, t_tg, t_ru, coalesce(p_sort_order, 100), coalesce(p_is_active, true), actor_id
    ) returning id into out_id;
  end if;

  return out_id;
end;
$$;

revoke all on function public.admin_upsert_document_subcategory(
  uuid, uuid, text, text, integer, boolean, text[]
) from public, anon, authenticated, service_role;

grant execute on function public.admin_upsert_document_subcategory(
  uuid, uuid, text, text, integer, boolean, text[]
) to authenticated;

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

-- 3. Authoritative Personal License Status (prevents cross-user personal payment inflation)
create or replace function public.get_license_status(p_org_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  lic public.school_licenses%rowtype;
  mem public.school_memberships%rowtype;
  now_ts timestamptz := now();
  grace_end timestamptz;
  eff_status text;
  allowed boolean;
  days_left integer;
  grace_left integer;
  is_personal_only_lic boolean := false;
begin
  if actor_id is null or p_org_id is null
     or (
       not smartmaktab_private.is_developer()
       and not smartmaktab_private.can_read_org(p_org_id)
       and not exists (
         select 1 from public.school_memberships m
         where m.user_id = actor_id and m.organization_id = p_org_id and m.account_active = true
       )
     ) then
    raise exception 'license read denied' using errcode = '42501';
  end if;

  select * into lic from public.school_licenses where organization_id = p_org_id;
  select * into mem from public.school_memberships where user_id = actor_id and organization_id = p_org_id;

  is_personal_only_lic := (
    lic.organization_id is null
    or coalesce(lic.notes, '') in ('auto_verified_ocr', 'payment_verified')
  );

  -- Personal trial/subscription schedule is authoritative when no admin org-wide contract overrides it,
  -- OR when personal subscription extends beyond an org-wide license
  if mem.id is not null and mem.subscription_expires_at is not null then
    if is_personal_only_lic or (
      lic.status <> 'suspended'
      and mem.subscription_status in ('trial', 'active')
      and mem.subscription_expires_at > now_ts
      and (lic.status = 'expired' or lic.expires_at < mem.subscription_expires_at)
    ) then
      if mem.subscription_status = 'suspended' or lic.status = 'suspended' then
        eff_status := 'suspended';
        allowed := false;
        days_left := 0;
      elsif now_ts <= mem.subscription_expires_at and mem.subscription_status in ('trial', 'active') then
        eff_status := mem.subscription_status;
        allowed := true;
        days_left := greatest(0, ceil(extract(epoch from (mem.subscription_expires_at - now_ts)) / 86400.0)::integer);
      else
        eff_status := 'expired';
        allowed := false;
        days_left := 0;
      end if;
      return jsonb_build_object(
        'configured', true,
        'organization_id', p_org_id,
        'status', mem.subscription_status,
        'effective_status', eff_status,
        'plan_code', 'personal_' || coalesce(mem.subscription_months, 1)::text || 'm',
        'starts_at', mem.created_at,
        'expires_at', mem.subscription_expires_at,
        'grace_days', 0,
        'grace_until', mem.subscription_expires_at,
        'offline_token_version', coalesce(lic.offline_token_version, 1),
        'access_allowed', allowed,
        'days_left', days_left,
        'grace_days_left', 0,
        'subscription_months', mem.subscription_months,
        'verification_status', mem.verification_status,
        'server_now', now_ts
      );
    end if;
  end if;

  if lic.organization_id is null or coalesce(lic.notes, '') in ('auto_verified_ocr', 'payment_verified') then
    return jsonb_build_object(
      'configured', false, 'organization_id', p_org_id, 'status', 'none', 'effective_status', 'none',
      'plan_code', null, 'expires_at', null, 'grace_days', 30, 'grace_until', null,
      'access_allowed', false, 'days_left', 0, 'grace_days_left', 0, 'server_now', now_ts
    );
  end if;

  grace_end := lic.expires_at + make_interval(days => lic.grace_days);
  if lic.status = 'suspended' then
    eff_status := 'suspended';
    allowed := false;
    days_left := 0;
    grace_left := 0;
  elsif now_ts <= lic.expires_at and lic.status in ('trial', 'active') then
    eff_status := lic.status;
    allowed := true;
    days_left := greatest(0, ceil(extract(epoch from (lic.expires_at - now_ts)) / 86400.0)::integer);
    grace_left := lic.grace_days;
  elsif lic.grace_days > 0 and now_ts <= grace_end and lic.status <> 'expired' then
    eff_status := 'grace';
    allowed := true;
    days_left := 0;
    grace_left := greatest(0, ceil(extract(epoch from (grace_end - now_ts)) / 86400.0)::integer);
  else
    eff_status := 'expired';
    allowed := false;
    days_left := 0;
    grace_left := 0;
  end if;

  return jsonb_build_object(
    'configured', true,
    'organization_id', p_org_id,
    'status', lic.status,
    'effective_status', eff_status,
    'plan_code', lic.plan_code,
    'starts_at', lic.starts_at,
    'expires_at', lic.expires_at,
    'grace_days', lic.grace_days,
    'grace_until', grace_end,
    'offline_token_version', lic.offline_token_version,
    'access_allowed', allowed,
    'days_left', days_left,
    'grace_days_left', grace_left,
    'server_now', now_ts
  );
end;
$$;

-- 4. submit_payment_receipt_v2: Underpayment Shortfall + Top-Up Completion + Cumulative Stacking
create or replace function public.submit_payment_receipt_v2(
  p_org_id uuid,
  p_receipt_hash text,
  p_provider_code text default 'manual',
  p_amount_declared numeric default null,
  p_currency text default 'TJS',
  p_ocr_text text default '',
  p_ocr_confidence numeric default null,
  p_ocr_payload jsonb default '{}'::jsonb,
  p_transaction_id text default null,
  p_recipient_account text default null,
  p_sender_account text default null,
  p_receipt_paid_at timestamptz default null,
  p_status_confirmed boolean default false,
  p_plan_code text default 'trial_10',
  p_primary_position text default null,
  p_extra_positions text[] default '{}'::text[],
  p_include_aliya boolean default false,
  p_months integer default 1,
  p_storage_pack_count integer default 0,
  p_receipt_image_data text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  actor_prof public.user_profiles%rowtype;
  mem_row public.school_memberships%rowtype;
  actor_login text := '';
  hash_clean text := lower(btrim(coalesce(p_receipt_hash, '')));
  tx_clean text := nullif(upper(regexp_replace(btrim(coalesce(p_transaction_id, '')), '[^A-Za-z0-9_-]', '', 'g')), '');
  recip_digits text := regexp_replace(coalesce(p_recipient_account, ''), '[^0-9]', '', 'g');
  recip_last9 text := nullif(right(regexp_replace(coalesce(p_recipient_account, ''), '[^0-9]', '', 'g'), 9), '');
  recip_clean text := nullif(regexp_replace(coalesce(p_recipient_account, ''), '[^0-9]', '', 'g'), '');
  sender_clean text := nullif(left(btrim(coalesce(p_sender_account, '')), 64), '');
  pos_clean text := nullif(lower(btrim(coalesce(p_primary_position, ''))), '');
  prov_clean text := lower(left(btrim(coalesce(p_provider_code, 'manual')), 40));
  ocr_txt text := coalesce(p_ocr_text, '');
  extras_clean text[] := '{}'::text[];
  aliya_flag boolean := coalesce(p_include_aliya, false);
  aliya_fee numeric(12,2) := case when coalesce(p_include_aliya, false) then 30.00 else 0.00 end;
  pack_clean integer := greatest(0, least(20, coalesce(p_storage_pack_count, 0)));
  pack_fee numeric(12,2) := greatest(0, least(20, coalesce(p_storage_pack_count, 0))) * 10.00;
  months_clean integer := case
    when coalesce(p_months, 1) >= 12 then 12
    when coalesce(p_months, 1) >= 9 then 9
    when coalesce(p_months, 1) >= 6 then 6
    when coalesce(p_months, 1) >= 3 then 3
    else 1
  end;
  discount_pct numeric(5,2) := case
    when months_clean = 12 then 15.00
    when months_clean = 9 then 10.00
    when months_clean = 6 then 5.00
    when months_clean = 3 then 3.00
    else 0.00
  end;
  required_days integer := case
    when months_clean = 12 then 365
    else months_clean * 30
  end;
  plan_row public.subscription_plans%rowtype;
  pos_row public.role_tariffs%rowtype;
  extra_sum numeric(12,2) := 0;
  monthly_amount numeric(12,2) := 10.00;
  required_amount numeric(12,2) := 10.00;
  prior_credit numeric(12,2) := 0.00;
  combined_paid numeric(12,2) := 0.00;
  shortfall_val numeric(12,2) := 0.00;
  overpaid_val numeric(12,2) := 0.00;
  required_devices integer := 2;
  chosen_plan text := coalesce(nullif(btrim(p_plan_code), ''), 'trial_10');
  ocr_source text := coalesce(p_ocr_payload ->> 'source', '');
  expected_recipient text := '992907972295';
  expected_last9 text := '907972295';
  is_dcity_receipt boolean := false;
  already_struck_hash boolean := false;
  status_ok boolean := coalesce(p_status_confirmed, false);
  auto_verified boolean := false;
  is_underpaid boolean := false;
  dup_row public.payment_submissions%rowtype;
  other_login_raw text;
  other_login_masked text;
  acct_opened_at timestamptz;
  min_mem_ts timestamptz;
  next_strikes integer;
  now_blacklisted boolean := false;
  mem_base timestamptz;
  target_exp timestamptz;
  target_date_str text;
  final_exp timestamptz;
  enriched_payload jsonb;
  output uuid;
begin
  if actor_id is null or p_org_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if not smartmaktab_private.can_write_school(p_org_id)
     and not exists (
       select 1 from public.school_memberships m
       where m.user_id = actor_id and m.organization_id = p_org_id and m.account_active = true
     ) then
    raise exception 'payment submission denied' using errcode = '42501';
  end if;

  if hash_clean !~ '^[a-f0-9]{64}$' then
    raise exception 'invalid receipt parameters' using errcode = '22023';
  end if;

  if tx_clean is not null and length(tx_clean) < 4 then
    tx_clean := null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('sm-pay-v2:' || coalesce(tx_clean, hash_clean), 0));
  perform pg_advisory_xact_lock(hashtextextended('sm-pay-user:' || actor_id::text, 0));

  select * into actor_prof from public.user_profiles where user_id = actor_id for update;
  actor_login := coalesce(nullif(btrim(actor_prof.login_name), ''), nullif(btrim(actor_prof.full_name), ''), actor_id::text);

  if coalesce(actor_prof.is_blacklisted, false) and not smartmaktab_private.is_developer() then
    return jsonb_build_object(
      'ok', false,
      'code', 'account_blacklisted',
      'strike_count', actor_prof.fraud_strike_count,
      'reason', coalesce(actor_prof.blacklist_reason, '')
    );
  end if;

  select * into plan_row from public.subscription_plans where code = chosen_plan and is_active = true;
  if not found then
    select * into plan_row from public.subscription_plans where is_active = true order by updated_at desc limit 1;
  end if;

  if plan_row.recipient_account is not null and length(regexp_replace(plan_row.recipient_account, '\D', '', 'g')) >= 9 then
    expected_recipient := regexp_replace(plan_row.recipient_account, '\D', '', 'g');
    expected_last9 := right(expected_recipient, 9);
  end if;

  -- Fallback recipient extraction from OCR text if client/edge omitted p_recipient_account
  if recip_clean is null and ocr_txt <> '' then
    if regexp_replace(ocr_txt, '[\s()-]', '', 'g') ~ '907972295' then
      recip_digits := '992907972295';
      recip_last9 := '907972295';
      recip_clean := '992907972295';
    end if;
  end if;

  -- GATE 1: Foreign / non-official recipient number -> warn politely & strike (3 strikes = blacklist)
  if recip_last9 is not null and recip_last9 <> expected_last9 then
    select exists (
      select 1 from public.payment_fraud_strikes fs
      where fs.user_id = actor_id
        and fs.receipt_hash = hash_clean
        and fs.reason = 'wrong_recipient'
    ) into already_struck_hash;

    if already_struck_hash then
      next_strikes := greatest(1, coalesce(actor_prof.fraud_strike_count, 1));
      now_blacklisted := actor_prof.is_blacklisted or (next_strikes >= 3);
    else
      next_strikes := coalesce(actor_prof.fraud_strike_count, 0) + 1;
      now_blacklisted := (next_strikes >= 3);

      update public.user_profiles
      set fraud_strike_count = next_strikes,
          is_blacklisted = is_blacklisted or now_blacklisted,
          blacklisted_at = case when now_blacklisted and blacklisted_at is null then now() else blacklisted_at end,
          blacklist_reason = case
            when now_blacklisted then '3 попытки отправки чека на чужой номер (' || coalesce(recip_clean, '') || ' вместо ' || expected_recipient || ')'
            else blacklist_reason
          end,
          updated_at = now()
      where user_id = actor_id;

      insert into public.payment_fraud_strikes (
        user_id, organization_id, login_name, receipt_hash, transaction_id, sender_account,
        reason, details
      ) values (
        actor_id, p_org_id, actor_login, hash_clean, tx_clean, sender_clean,
        'wrong_recipient',
        jsonb_build_object(
          'strike_number', next_strikes,
          'recipient_account', recip_clean,
          'expected_recipient', expected_recipient,
          'amount', p_amount_declared,
          'provider_code', prov_clean
        )
      );

      insert into public.user_notifications (
        user_id, organization_id, kind, title_tg, title_ru, body_tg, body_ru, meta
      ) values (
        actor_id, p_org_id, 'payment_fraud_warning',
        case when now_blacklisted then 'Ҳисоби шумо маҳкам карда шуд (3/3)' else 'Огоҳӣ: чек ба рақами дигар (' || next_strikes::text || '/3)' end,
        case when now_blacklisted then 'Аккаунт заблокирован (3/3)' else 'Предупреждение: перевод на другой номер (' || next_strikes::text || '/3)' end,
        case when now_blacklisted
          then 'Барои 3 кӯшиши фиристодани чеке, ки ба рақами бегона (' || coalesce(recip_clean, '') || ' ба ҷои 907972295) гузаронида шудааст, ҳисоби шумо маҳкам карда шуд. Ба маъмурият муроҷиат намоед.'
          else 'Маблағи ин чек ба рақами дигар (' || coalesce(recip_clean, '') || ') фиристода шудааст, на ба рақами расмии мо 907972295. Шояд шумо иштибоҳан чекро омехта кардаед ё кӯшиши сӯиистифода ҷой дорад — ҳангоми кӯшиши 3-юм ҳисоби шумо маҳкам мешавад (' || next_strikes::text || '/3).'
        end,
        case when now_blacklisted
          then 'При 3-й попытке отправки чека на чужой номер (' || coalesce(recip_clean, '') || ' вместо 907972295) ваш аккаунт заблокирован и внесён в чёрный список. Обратитесь к администратору.'
          else 'Средства по этому чеку отправлены на другой номер (' || coalesce(recip_clean, '') || '), а не на наш номер 907972295. Возможно, вы перепутали чек или пытаетесь совершить злоумышленное действие — при 3-й попытке ваш аккаунт заблокируется (' || next_strikes::text || '/3).'
        end,
        jsonb_build_object(
          'strike_count', next_strikes,
          'blacklisted', now_blacklisted,
          'recipient_account', recip_clean,
          'expected_recipient', expected_recipient
        )
      );

      if now_blacklisted and not smartmaktab_private.is_developer() then
        update public.school_memberships set account_active = false where user_id = actor_id;
      end if;
    end if;

    return jsonb_build_object(
      'ok', false,
      'code', 'wrong_recipient',
      'recipient_account', recip_clean,
      'expected_recipient', expected_recipient,
      'strike_count', next_strikes,
      'blacklisted', now_blacklisted
    );
  end if;

  -- GATE 2: Missing / unreadable recipient -> strictly reject
  if recip_last9 is null or length(recip_digits) < 9 then
    return jsonb_build_object(
      'ok', false,
      'code', 'missing_recipient',
      'expected_recipient', expected_recipient
    );
  end if;

  -- GATE 3: Strict status confirmation check (especially DC City "Статус: Успешный")
  is_dcity_receipt := (
    prov_clean in ('dcity', 'dushanbe_city')
    or ocr_txt ~* '(душанбе\s+сити|dushanbe\s+city|510022404|\mdc\s+city\M)'
  );
  if is_dcity_receipt and ocr_txt ~* 'статус\s*:' and ocr_txt !~* 'статус\s*:+\s*успешн' then
    status_ok := false;
  end if;
  if ocr_txt ~* '(в\s+ожидани[ия]|в\s+обработк[еи]|отказ|отклонен|отменен|неуспешн|не\s+выполнен|не\s+исполнен)' then
    status_ok := false;
  end if;

  if not status_ok then
    return jsonb_build_object(
      'ok', false,
      'code', case when is_dcity_receipt then 'dcity_status_not_successful' else 'unconfirmed_receipt_status' end,
      'provider_code', prov_clean
    );
  end if;

  -- GATE 4: Check duplicate receipt (by file hash, transaction number, or exact provider+timestamp+amount)
  select * into dup_row
  from public.payment_submissions ps
  where ps.receipt_hash = hash_clean
     or (tx_clean is not null and ps.transaction_id is not null and upper(btrim(ps.transaction_id)) = tx_clean)
     or (
       p_receipt_paid_at is not null
       and ps.receipt_paid_at is not null
       and ps.receipt_paid_at = p_receipt_paid_at
       and ps.provider_code = prov_clean
       and coalesce(ps.amount_declared, -1) = coalesce(p_amount_declared, -2)
     )
  order by (ps.submitted_by <> actor_id) desc, ps.created_at asc
  limit 1;

  if found then
    if dup_row.submitted_by = actor_id then
      return jsonb_build_object(
        'ok', false,
        'code', 'duplicate_own_receipt',
        'prev_submission_id', dup_row.id,
        'prev_plan', dup_row.plan_code,
        'prev_primary_position', dup_row.ocr_payload ->> 'primary_position',
        'prev_include_aliya', dup_row.include_aliya,
        'prev_storage_pack_count', dup_row.storage_pack_count,
        'prev_months', coalesce((dup_row.ocr_payload ->> 'months')::integer, 1),
        'prev_used_at', dup_row.created_at,
        'prev_status', dup_row.status
      );
    else
      select coalesce(nullif(btrim(up.login_name), ''), nullif(btrim(up.full_name), ''), 'user')
      into other_login_raw
      from public.user_profiles up
      where up.user_id = dup_row.submitted_by;
      other_login_masked := smartmaktab_private.mask_user_login(other_login_raw);

      next_strikes := coalesce(actor_prof.fraud_strike_count, 0) + 1;
      now_blacklisted := (next_strikes >= 3);

      update public.user_profiles
      set fraud_strike_count = next_strikes,
          is_blacklisted = is_blacklisted or now_blacklisted,
          blacklisted_at = case when now_blacklisted and blacklisted_at is null then now() else blacklisted_at end,
          blacklist_reason = case
            when now_blacklisted then '3 попытки отправки чужого/использованного чека (TX: ' || coalesce(tx_clean, left(hash_clean, 10)) || ')'
            else blacklist_reason
          end,
          updated_at = now()
      where user_id = actor_id;

      insert into public.payment_fraud_strikes (
        user_id, organization_id, login_name, receipt_hash, transaction_id, sender_account,
        reason, matched_user_id, matched_user_login, details
      ) values (
        actor_id, p_org_id, actor_login, hash_clean, tx_clean, sender_clean,
        'duplicate_other_user', dup_row.submitted_by, coalesce(other_login_raw, ''),
        jsonb_build_object('strike_number', next_strikes, 'matched_payment_id', dup_row.id, 'matched_created_at', dup_row.created_at, 'amount', p_amount_declared)
      );

      insert into public.user_notifications (
        user_id, organization_id, kind, title_tg, title_ru, body_tg, body_ru, meta
      ) values (
        actor_id, p_org_id, 'payment_fraud_warning',
        case when now_blacklisted then 'Ҳисоби шумо маҳдуд карда шуд (рӯйхати сиёҳ)' else 'Огоҳӣ: чеки бегона (' || next_strikes::text || '/3)' end,
        case when now_blacklisted then 'Аккаунт заблокирован (чёрный список)' else 'Предупреждение: чужой чек (' || next_strikes::text || '/3)' end,
        case when now_blacklisted
          then 'Барои 3 маротиба фиристодани чеки бегона ё беэътибор логини шумо ба рӯйхати сиёҳ ворид шуд. Ба маъмурият муроҷиат намоед.'
          else 'Ин чек аллакай аз ҷониби корбар ' || other_login_masked || ' фиристода шудааст. Ҳангоми такрор шумо шартномаро вайрон мекунед — ҳисоби шумо метавонад маҳкам шавад (' || next_strikes::text || '/3).'
        end,
        case when now_blacklisted
          then 'За 3 попытки отправки чужого или недействительного чека ваш логин внесён в чёрный список. Решение о разблокировке принимает администратор.'
          else 'Этот чек уже был отправлен пользователем ' || other_login_masked || '. При повторной попытке вы нарушаете соглашение — имейте в виду, ваш аккаунт может быть заблокирован (' || next_strikes::text || '/3).'
        end,
        jsonb_build_object('strike_count', next_strikes, 'blacklisted', now_blacklisted, 'other_login', other_login_masked)
      );

      if now_blacklisted and not smartmaktab_private.is_developer() then
        update public.school_memberships set account_active = false where user_id = actor_id;
      end if;

      return jsonb_build_object(
        'ok', false,
        'code', 'fraud_other_user',
        'other_login', other_login_masked,
        'strike_count', next_strikes,
        'blacklisted', now_blacklisted
      );
    end if;
  end if;

  -- GATE 5: Check receipt timestamp predating account opening
  select min(m.created_at) into min_mem_ts from public.school_memberships m where m.user_id = actor_id;
  acct_opened_at := least(coalesce(actor_prof.created_at, now()), coalesce(min_mem_ts, now()));

  if p_receipt_paid_at is not null and p_receipt_paid_at < (acct_opened_at - interval '12 hours') then
    next_strikes := coalesce(actor_prof.fraud_strike_count, 0) + 1;
    now_blacklisted := (next_strikes >= 3);

    update public.user_profiles
    set fraud_strike_count = next_strikes,
        is_blacklisted = is_blacklisted or now_blacklisted,
        blacklisted_at = case when now_blacklisted and blacklisted_at is null then now() else blacklisted_at end,
        blacklist_reason = case
          when now_blacklisted then '3 попытки отправки старых чеков до открытия аккаунта'
          else blacklist_reason
        end,
        updated_at = now()
    where user_id = actor_id;

    insert into public.payment_fraud_strikes (
      user_id, organization_id, login_name, receipt_hash, transaction_id, sender_account,
      reason, details
    ) values (
      actor_id, p_org_id, actor_login, hash_clean, tx_clean, sender_clean,
      'before_account_created',
      jsonb_build_object('strike_number', next_strikes, 'receipt_paid_at', p_receipt_paid_at, 'account_opened_at', acct_opened_at, 'amount', p_amount_declared)
    );

    insert into public.user_notifications (
      user_id, organization_id, kind, title_tg, title_ru, body_tg, body_ru, meta
    ) values (
      actor_id, p_org_id, 'payment_fraud_warning',
      case when now_blacklisted then 'Ҳисоби шумо маҳдуд карда шуд (рӯйхати сиёҳ)' else 'Огоҳӣ: чеки кӯҳна (' || next_strikes::text || '/3)' end,
      case when now_blacklisted then 'Аккаунт заблокирован (чёрный список)' else 'Предупреждение: старый чек (' || next_strikes::text || '/3)' end,
      case when now_blacklisted
        then 'Барои 3 маротиба фиристодани чеки кӯҳна (пеш аз кушодани ҳисоб) логини шумо ба рӯйхати сиёҳ ворид шуд.'
        else 'Ин чек пеш аз кушодани ҳисоби шумо пардохт шудааст ва қабул намешавад. Ҳангоми такрор шумо шартномаро вайрон мекунед — ҳисоби шумо метавонад маҳкам шавад (' || next_strikes::text || '/3).'
      end,
      case when now_blacklisted
        then 'За 3 попытки отправки старых чеков (до открытия аккаунта) ваш логин внесён в чёрный список.'
        else 'Этот чек был оплачен до открытия вашего аккаунта и не может быть принят. При повторной попытке вы нарушаете соглашение — имейте в виду, ваш аккаунт может быть заблокирован (' || next_strikes::text || '/3).'
      end,
      jsonb_build_object('strike_count', next_strikes, 'blacklisted', now_blacklisted, 'receipt_paid_at', p_receipt_paid_at, 'account_opened_at', acct_opened_at)
    );

    if now_blacklisted and not smartmaktab_private.is_developer() then
      update public.school_memberships set account_active = false where user_id = actor_id;
    end if;

    return jsonb_build_object(
      'ok', false,
      'code', 'fraud_before_account',
      'receipt_paid_at', p_receipt_paid_at,
      'account_opened_at', acct_opened_at,
      'strike_count', next_strikes,
      'blacklisted', now_blacklisted
    );
  end if;

  -- Lock user's membership row to read current expiration & locked positions
  select * into mem_row
  from public.school_memberships
  where user_id = actor_id and organization_id = p_org_id
  for update;

  if pos_clean is null and mem_row.primary_position is not null then
    pos_clean := mem_row.primary_position;
  end if;

  -- GATE 6: Calculate tariff (using user's assigned positions if none passed)
  if pos_clean is not null then
    select * into pos_row from public.role_tariffs where position_code = pos_clean and is_active = true;
    if found then
      select coalesce(array_agg(distinct val order by val), '{}'::text[])
      into extras_clean
      from unnest(
        case
          when coalesce(array_length(p_extra_positions, 1), 0) > 0 then p_extra_positions
          else coalesce(mem_row.extra_positions, '{}'::text[])
        end
      ) as val
      where val is not null and btrim(val) <> '' and val <> pos_clean
        and exists (select 1 from public.role_tariffs rt where rt.position_code = val and rt.is_active = true);

      select coalesce(sum(rt.extra_price_tjs), 0)
      into extra_sum
      from public.role_tariffs rt
      where position_code = any(extras_clean);

      monthly_amount := pos_row.base_price_tjs + extra_sum + aliya_fee + pack_fee;
      required_amount := round(monthly_amount * months_clean * (1 - discount_pct / 100.0), 2);
      required_devices := least(40, greatest(coalesce(pos_row.default_max_devices, 2), (1 + coalesce(array_length(extras_clean, 1), 0)) * 2));
      chosen_plan := 'pos:' || pos_clean || ':' || months_clean::text || 'm'
        || case when aliya_flag then '+aliya' else '' end
        || case when pack_clean > 0 then '+pack' || pack_clean::text else '' end;
    else
      pos_clean := null;
    end if;
  end if;

  if pos_clean is null and plan_row.code is not null then
    monthly_amount := plan_row.price_tjs + aliya_fee + pack_fee;
    required_amount := round(monthly_amount * months_clean * (1 - discount_pct / 100.0), 2);
    chosen_plan := plan_row.code || ':' || months_clean::text || 'm'
      || case when pack_clean > 0 then '+pack' || pack_clean::text else '' end;
  end if;

  -- Calculate cumulative expiration baseline (stacks onto remaining time!)
  mem_base := greatest(now(), coalesce(mem_row.subscription_expires_at, now()));
  target_exp := mem_base + make_interval(days => required_days);
  target_date_str := to_char(target_exp at time zone 'Asia/Dushanbe', 'DD.MM.YYYY');

  -- Sum any existing unapplied partial/underpaid credit for this user & org
  select coalesce(sum(ps.amount_declared), 0)
  into prior_credit
  from public.payment_submissions ps
  where ps.submitted_by = actor_id
    and ps.organization_id = p_org_id
    and ps.status = 'underpaid';

  combined_paid := round(prior_credit + coalesce(p_amount_declared, 0), 2);

  if required_amount > 0 and p_amount_declared is not null and p_amount_declared > 0 and combined_paid < required_amount then
    is_underpaid := true;
    shortfall_val := round(required_amount - combined_paid, 2);
    overpaid_val := 0.00;
  elsif required_amount > 0 and combined_paid > required_amount then
    overpaid_val := round(combined_paid - required_amount, 2);
  end if;

  if not is_underpaid
     and ocr_source in ('ocr_space', 'pdf_text')
     and status_ok = true
     and tx_clean is not null
     and recip_last9 = expected_last9
     and combined_paid >= required_amount then
    auto_verified := true;
  end if;

  enriched_payload := coalesce(p_ocr_payload, '{}'::jsonb) || jsonb_build_object(
    'primary_position', pos_clean,
    'extra_positions', to_jsonb(extras_clean),
    'include_aliya', aliya_flag,
    'storage_pack_count', pack_clean,
    'months', months_clean,
    'discount_pct', discount_pct,
    'expected_amount_tjs', required_amount,
    'expected_days', required_days,
    'prior_credit_tjs', prior_credit,
    'combined_paid_tjs', combined_paid,
    'shortfall_amount_tjs', shortfall_val,
    'target_expires_at', target_exp,
    'sender_account', sender_clean,
    'receipt_paid_at', p_receipt_paid_at
  );

  -- Keep only the single latest receipt image per user
  if p_receipt_image_data is not null and length(p_receipt_image_data) > 0 and length(p_receipt_image_data) <= 450000 then
    update public.payment_submissions
       set receipt_image_data = null
     where submitted_by = actor_id
       and receipt_image_data is not null;
  end if;

  insert into public.payment_submissions (
    organization_id, submitted_by, provider_code, receipt_hash, amount_declared, expected_amount, overpaid_amount, shortfall_amount, currency,
    ocr_text, ocr_confidence, ocr_payload, transaction_id, recipient_account, sender_account, receipt_paid_at,
    status_confirmed, plan_code, include_aliya, storage_pack_count, receipt_image_data,
    status, review_note, reviewed_by, reviewed_at
  ) values (
    p_org_id, actor_id, prov_clean, hash_clean, p_amount_declared, required_amount, overpaid_val, shortfall_val,
    upper(coalesce(nullif(btrim(p_currency), ''), 'TJS')),
    left(ocr_txt, 12000), p_ocr_confidence, enriched_payload,
    tx_clean, recip_clean, sender_clean, p_receipt_paid_at,
    status_ok, chosen_plan, aliya_flag, pack_clean,
    case when p_receipt_image_data is not null and length(p_receipt_image_data) <= 450000 then p_receipt_image_data else null end,
    case when auto_verified then 'verified' when is_underpaid then 'underpaid' else 'pending' end,
    case
      when auto_verified and prior_credit > 0 then 'auto_verified_topup_complete'
      when auto_verified then 'auto_verified_ocr'
      when is_underpaid then 'underpaid_shortfall'
      else ''
    end,
    case when auto_verified then actor_id else null end,
    case when auto_verified then now() else null end
  ) returning id into output;

  if is_underpaid then
    insert into public.user_notifications (
      user_id, organization_id, kind, title_tg, title_ru, body_tg, body_ru, meta
    ) values (
      actor_id,
      p_org_id,
      'payment_underpaid',
      'Норасоии маблағ барои фаъолсозии обуна',
      'Недостаточная сумма для активации подписки',
      'Шояд шумо намедонед, аммо тарофаи шумо ' || regexp_replace(required_amount::text, '\.00$', '')
        || ' сомонӣ аст — барои он ки ҳисоби шумо то ' || target_date_str
        || ' фаъол гардад, ба шумо боз ' || regexp_replace(shortfall_val::text, '\.00$', '') || ' сомонӣ пардохт кардан лозим аст.',
      'Возможно, вы не знаете, но ваш тариф стоит ' || regexp_replace(required_amount::text, '\.00$', '')
        || ' сомони — вам не хватает ещё оплатить ' || regexp_replace(shortfall_val::text, '\.00$', '')
        || ' сомони, чтобы ваш аккаунт заработал до ' || target_date_str || '.',
      jsonb_build_object(
        'payment_id', output,
        'expected_amount', required_amount,
        'amount_declared', p_amount_declared,
        'credited_total', combined_paid,
        'shortfall_amount', shortfall_val,
        'target_expires_at', target_exp
      )
    );

    return jsonb_build_object(
      'ok', true,
      'submission_id', output,
      'status', 'underpaid',
      'expected_amount', required_amount,
      'amount_declared', p_amount_declared,
      'credited_total', combined_paid,
      'shortfall_amount', shortfall_val,
      'overpaid_amount', 0,
      'target_expires_at', target_exp,
      'expires_at', mem_row.subscription_expires_at
    );
  end if;

  if auto_verified then
    if prior_credit > 0 then
      update public.payment_submissions
      set status = 'verified',
          shortfall_amount = 0,
          review_note = 'settled_by_topup',
          reviewed_by = actor_id,
          reviewed_at = now(),
          receipt_image_data = null
      where submitted_by = actor_id
        and organization_id = p_org_id
        and status = 'underpaid'
        and id <> output;
    end if;

    final_exp := target_exp;

    if mem_row.id is not null then
      update public.school_memberships
      set primary_position = coalesce(primary_position, pos_clean),
          extra_positions = case
            when coalesce(primary_position, pos_clean) is null then extra_positions
            else (
              select coalesce(array_agg(distinct val order by val), '{}'::text[])
              from unnest(coalesce(extra_positions, '{}'::text[]) || extras_clean) as val
              where val <> coalesce(primary_position, pos_clean)
            )
          end,
          max_extra_positions = greatest(
            max_extra_positions,
            (
              select coalesce(count(distinct val)::integer, 0)
              from unnest(coalesce(extra_positions, '{}'::text[]) || extras_clean) as val
              where val <> coalesce(primary_position, pos_clean)
            )
          ),
          max_devices = least(40, greatest(
            max_devices,
            required_devices,
            (1 + (
              select coalesce(count(distinct val)::integer, 0)
              from unnest(coalesce(extra_positions, '{}'::text[]) || extras_clean) as val
              where val <> coalesce(primary_position, pos_clean)
            )) * 2
          )),
          aliya_enabled = aliya_enabled or aliya_flag,
          aliya_expires_at = case
            when aliya_flag then greatest(now(), coalesce(aliya_expires_at, mem_row.subscription_expires_at, now())) + make_interval(days => required_days)
            else aliya_expires_at
          end,
          storage_pack_count = greatest(storage_pack_count, pack_clean),
          storage_pack_expires_at = case
            when pack_clean > 0 then greatest(now(), coalesce(storage_pack_expires_at, mem_row.subscription_expires_at, now())) + make_interval(days => required_days)
            else storage_pack_expires_at
          end,
          subscription_status = 'active',
          subscription_months = case
            when mem_row.subscription_status = 'active' and coalesce(mem_row.subscription_expires_at, now()) > now()
              then coalesce(mem_row.subscription_months, 0) + months_clean
            else months_clean
          end,
          subscription_expires_at = final_exp
      where id = mem_row.id;
    else
      perform smartmaktab_private.upsert_org_license_internal(
        p_org_id, 'active', chosen_plan, final_exp, 30, 'auto_verified_ocr',
        1, greatest(1, 1 + coalesce(array_length(extras_clean, 1), 0)), required_devices, actor_id
      );
    end if;

    perform smartmaktab_private.push_payment_approval_notifications(
      actor_id, p_org_id, final_exp, combined_paid, required_amount, output
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'submission_id', output,
    'status', case when auto_verified then 'verified' else 'pending' end,
    'expected_amount', required_amount,
    'amount_declared', p_amount_declared,
    'credited_total', combined_paid,
    'shortfall_amount', 0,
    'overpaid_amount', overpaid_val,
    'target_expires_at', target_exp,
    'expires_at', final_exp
  );
end;
$$;

-- 5. Update admin_review_payment: supports reviewing 'pending' & 'underpaid',
--    stacks subscription_expires_at cumulatively, and purges rejected receipt blobs
create or replace function public.admin_review_payment(
  p_payment_id uuid,
  p_decision text,
  p_review_note text default '',
  p_extend_days integer default 30,
  p_plan_code text default 'standard'
) returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  sub_row public.payment_submissions%rowtype;
  mem_row public.school_memberships%rowtype;
  org_reg text := null;
  mem_base timestamptz;
  final_exp timestamptz;
  expected_amt numeric;
  req_pos text;
  req_extras text[];
  req_aliya boolean;
  req_packs integer;
  req_days integer;
  req_months integer;
  cur_lic public.school_licenses%rowtype;
begin
  if p_decision not in ('verified', 'rejected') or p_extend_days < 0 or p_extend_days > 3650 then
    raise exception 'invalid payment decision' using errcode = '22023';
  end if;
  select * into sub_row from public.payment_submissions where id = p_payment_id for update;
  if not found then raise exception 'payment not found' using errcode = '55000'; end if;
  select o.region_name into org_reg from public.organizations o where o.id = sub_row.organization_id;
  if not smartmaktab_private.has_admin_permission('payments', org_reg) then
    raise exception 'super_admin required' using errcode = '42501';
  end if;
  if sub_row.status not in ('pending', 'underpaid') then
    raise exception 'payment already reviewed' using errcode = '55000';
  end if;

  expected_amt := coalesce(sub_row.expected_amount, nullif((sub_row.ocr_payload ->> 'expected_amount_tjs')::numeric, 0), 0);

  update public.payment_submissions
  set status = p_decision,
      shortfall_amount = case when p_decision in ('verified', 'rejected') then 0 else shortfall_amount end,
      receipt_image_data = case when p_decision = 'rejected' then null else receipt_image_data end,
      review_note = left(coalesce(p_review_note, ''), 400),
      reviewed_by = actor_id,
      reviewed_at = now()
  where id = sub_row.id;

  req_days := case
    when p_extend_days <= 0 then 0
    when p_extend_days <> 30 then p_extend_days
    else coalesce(nullif((sub_row.ocr_payload ->> 'expected_days')::integer, 0), p_extend_days)
  end;
  req_months := case
    when p_extend_days <> 30 and p_extend_days > 0 then
      case
        when p_extend_days >= 360 then 12
        when p_extend_days >= 260 then 9
        when p_extend_days >= 175 then 6
        when p_extend_days >= 85 then 3
        else greatest(1, round(p_extend_days / 30.0)::integer)
      end
    else coalesce(nullif((sub_row.ocr_payload ->> 'months')::integer, 0), greatest(1, round(req_days / 30.0)::integer))
  end;

  if p_decision = 'verified' and req_days > 0 then
    req_pos := nullif(btrim(coalesce(sub_row.ocr_payload ->> 'primary_position', '')), '');
    req_aliya := coalesce(sub_row.include_aliya, (sub_row.ocr_payload ->> 'include_aliya')::boolean, false);
    req_packs := greatest(0, coalesce(sub_row.storage_pack_count, (sub_row.ocr_payload ->> 'storage_pack_count')::integer, 0));
    select coalesce(array_agg(x), '{}'::text[])
    into req_extras
    from jsonb_array_elements_text(coalesce(sub_row.ocr_payload -> 'extra_positions', '[]'::jsonb)) as x
    where exists (select 1 from public.role_tariffs rt where rt.position_code = x);

    if sub_row.submitted_by is not null then
      update public.payment_submissions
      set status = 'verified',
          shortfall_amount = 0,
          review_note = 'settled_by_admin',
          reviewed_by = actor_id,
          reviewed_at = now(),
          receipt_image_data = null
      where submitted_by = sub_row.submitted_by
        and organization_id = sub_row.organization_id
        and status = 'underpaid'
        and id <> sub_row.id;

      select * into mem_row
      from public.school_memberships
      where user_id = sub_row.submitted_by and organization_id = sub_row.organization_id
      for update;

      if mem_row.id is not null then
        mem_base := greatest(now(), coalesce(mem_row.subscription_expires_at, now()));
        final_exp := mem_base + make_interval(days => req_days);

        update public.school_memberships
        set primary_position = coalesce(req_pos, primary_position),
            extra_positions = case
              when coalesce(array_length(req_extras, 1), 0) > 0 then req_extras
              else extra_positions
            end,
            max_extra_positions = greatest(max_extra_positions, coalesce(array_length(req_extras, 1), 0)),
            max_devices = greatest(max_devices, least(40, (1 + coalesce(array_length(req_extras, 1), 0)) * 2)),
            aliya_enabled = aliya_enabled or req_aliya,
            aliya_expires_at = case
              when req_aliya then greatest(now(), coalesce(aliya_expires_at, mem_row.subscription_expires_at, now())) + make_interval(days => req_days)
              else aliya_expires_at
            end,
            storage_pack_count = greatest(storage_pack_count, req_packs),
            storage_pack_expires_at = case
              when req_packs > 0 then greatest(now(), coalesce(storage_pack_expires_at, mem_row.subscription_expires_at, now())) + make_interval(days => req_days)
              else storage_pack_expires_at
            end,
            subscription_status = 'active',
            subscription_months = case
              when mem_row.subscription_status = 'active' and coalesce(mem_row.subscription_expires_at, now()) > now()
                then coalesce(mem_row.subscription_months, 0) + req_months
              else req_months
            end,
            subscription_expires_at = final_exp
        where id = mem_row.id;
      else
        select * into cur_lic from public.school_licenses where organization_id = sub_row.organization_id;
        final_exp := greatest(now(), coalesce(cur_lic.expires_at, now())) + make_interval(days => req_days);
        perform smartmaktab_private.upsert_org_license_internal(
          sub_row.organization_id,
          'active',
          coalesce(nullif(btrim(sub_row.plan_code), ''), nullif(btrim(p_plan_code), ''), 'standard'),
          final_exp,
          coalesce(cur_lic.grace_days, 30),
          'payment_verified',
          greatest(coalesce(cur_lic.max_accounts, 1), 1),
          greatest(coalesce(cur_lic.max_positions_per_account, 1), 1 + coalesce(array_length(req_extras, 1), 0)),
          greatest(coalesce(cur_lic.default_max_devices, 2), least(40, (1 + coalesce(array_length(req_extras, 1), 0)) * 2)),
          actor_id
        );
      end if;

      perform smartmaktab_private.push_payment_approval_notifications(
        sub_row.submitted_by,
        sub_row.organization_id,
        final_exp,
        sub_row.amount_declared,
        expected_amt,
        sub_row.id
      );
    end if;
  elsif p_decision = 'rejected' and sub_row.submitted_by is not null then
    insert into public.user_notifications (
      user_id, organization_id, kind, title_tg, title_ru, body_tg, body_ru, meta
    ) values (
      sub_row.submitted_by,
      sub_row.organization_id,
      'payment_rejected',
      'Чеки пардохт рад карда шуд',
      'Чек оплаты отклонён',
      'Чеки фиристодаи шумо ҳангоми тафтиш тасдиқ нашуд.' || case when coalesce(btrim(p_review_note), '') <> '' then ' Сабаб: ' || left(btrim(p_review_note), 200) else '' end,
      'Отправленный вами чек не прошёл проверку.' || case when coalesce(btrim(p_review_note), '') <> '' then ' Причина: ' || left(btrim(p_review_note), 200) else '' end,
      jsonb_build_object('payment_id', sub_row.id, 'note', left(coalesce(p_review_note, ''), 200))
    );
  end if;
  return sub_row.id;
end;
$$;

-- 6. Clean User Receipt History (only valid verified + active underpaid balance; never rejected)
create or replace function public.get_my_payment_submissions(p_org_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  out_rows jsonb;
begin
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', ps.id,
    'organization_id', ps.organization_id,
    'provider_code', ps.provider_code,
    'amount_declared', ps.amount_declared,
    'expected_amount', coalesce(ps.expected_amount, nullif((ps.ocr_payload ->> 'expected_amount_tjs')::numeric, 0)),
    'overpaid_amount', ps.overpaid_amount,
    'shortfall_amount', coalesce(ps.shortfall_amount, 0),
    'currency', ps.currency,
    'transaction_id', ps.transaction_id,
    'sender_account', ps.sender_account,
    'receipt_paid_at', ps.receipt_paid_at,
    'plan_code', ps.plan_code,
    'primary_position', ps.ocr_payload ->> 'primary_position',
    'months', coalesce((ps.ocr_payload ->> 'months')::integer, 1),
    'include_aliya', ps.include_aliya,
    'storage_pack_count', ps.storage_pack_count,
    'status', ps.status,
    'review_note', ps.review_note,
    'reviewed_at', ps.reviewed_at,
    'created_at', ps.created_at,
    'target_expires_at', coalesce(
      nullif(ps.ocr_payload ->> 'target_expires_at', '')::timestamptz,
      greatest(now(), coalesce(sm.subscription_expires_at, now()))
        + make_interval(days => coalesce(nullif((ps.ocr_payload ->> 'expected_days')::integer, 0), 30))
    ),
    'subscription_expires_at', sm.subscription_expires_at
  ) order by ps.created_at desc), '[]'::jsonb)
  into out_rows
  from (
    select *
    from public.payment_submissions p
    where p.submitted_by = actor_id
      and p.status in ('verified', 'underpaid')
      and (p_org_id is null or p.organization_id = p_org_id)
    order by p.created_at desc
    limit 20
  ) ps
  left join public.school_memberships sm
    on sm.user_id = ps.submitted_by and sm.organization_id = ps.organization_id;

  return out_rows;
end;
$$;

-- 7. Enriched Admin Payment Submissions List (exposes shortfall_amount & is_underpaid)
create or replace function public.admin_list_payment_submissions()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  mgr_scope text := '';
  out_rows jsonb;
begin
  if not smartmaktab_private.has_admin_permission('payments', null) then
    raise exception 'super_admin required' using errcode = '42501';
  end if;

  if not smartmaktab_private.is_developer() then
    select coalesce(am.region_scope, '') into mgr_scope
    from public.admin_managers am
    where am.user_id = auth.uid() and am.is_active = true;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', ps.id,
    'organization_id', ps.organization_id,
    'organization_name', coalesce(o.name, ''),
    'organization_kind', coalesce(o.kind, 'school'),
    'authority_tier', coalesce(o.authority_tier, ''),
    'region_name', coalesce(o.region_name, ''),
    'district_name', coalesce(o.district_name, ''),
    'school_code', coalesce(o.school_code, ''),
    'submitted_by', ps.submitted_by,
    'login_name', coalesce(nullif(btrim(up.login_name), ''), ''),
    'full_name', coalesce(nullif(btrim(up.full_name), ''), ''),
    'is_blacklisted', coalesce(up.is_blacklisted, false),
    'fraud_strike_count', coalesce(up.fraud_strike_count, 0),
    'provider_code', ps.provider_code,
    'receipt_hash', ps.receipt_hash,
    'amount_declared', ps.amount_declared,
    'expected_amount', coalesce(ps.expected_amount, nullif((ps.ocr_payload ->> 'expected_amount_tjs')::numeric, 0)),
    'overpaid_amount', ps.overpaid_amount,
    'shortfall_amount', coalesce(
      nullif(ps.shortfall_amount, 0),
      case
        when ps.status = 'underpaid'
             and coalesce(ps.expected_amount, 0) > coalesce(ps.amount_declared, 0)
          then round(ps.expected_amount - coalesce(ps.amount_declared, 0), 2)
        else 0
      end
    ),
    'is_underpaid', (ps.status = 'underpaid'),
    'currency', ps.currency,
    'ocr_text', ps.ocr_text,
    'ocr_confidence', ps.ocr_confidence,
    'ocr_payload', ps.ocr_payload,
    'transaction_id', ps.transaction_id,
    'recipient_account', ps.recipient_account,
    'sender_account', coalesce(ps.sender_account, ps.ocr_payload ->> 'sender_account', ''),
    'receipt_paid_at', ps.receipt_paid_at,
    'status_confirmed', ps.status_confirmed,
    'plan_code', ps.plan_code,
    'primary_position', coalesce(ps.ocr_payload ->> 'primary_position', sm.primary_position, ''),
    'extra_positions', coalesce(ps.ocr_payload -> 'extra_positions', to_jsonb(coalesce(sm.extra_positions, '{}'::text[]))),
    'months', coalesce((ps.ocr_payload ->> 'months')::integer, 1),
    'include_aliya', ps.include_aliya,
    'storage_pack_count', ps.storage_pack_count,
    'has_image', (ps.receipt_image_data is not null and length(ps.receipt_image_data) > 32),
    'status', ps.status,
    'review_note', ps.review_note,
    'reviewed_at', ps.reviewed_at,
    'created_at', ps.created_at,
    'subscription_expires_at', sm.subscription_expires_at
  ) order by (ps.status = 'underpaid') desc, ps.created_at desc), '[]'::jsonb)
  into out_rows
  from public.payment_submissions ps
  left join public.organizations o on o.id = ps.organization_id
  left join public.user_profiles up on up.user_id = ps.submitted_by
  left join public.school_memberships sm on sm.user_id = ps.submitted_by and sm.organization_id = ps.organization_id
  where mgr_scope = '' or coalesce(o.region_name, '') = mgr_scope;

  return out_rows;
end;
$$;

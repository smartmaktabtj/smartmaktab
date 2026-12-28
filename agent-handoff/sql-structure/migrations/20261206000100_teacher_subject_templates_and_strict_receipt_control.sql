-- Stage 7:
-- 1) Mandatory teacher subject targeting (target_subjects text[]) on document_templates,
--    admin_list_document_catalog, admin_upsert_document_template, and get_position_document_library.
-- 2) Strict payment receipt control: accept ONLY transfers to our official recipient (907972295 / 992907972295)
--    with confirmed status (DC City strictly requires "Статус: Успешный"). Foreign-recipient receipts
--    are never stored as pending — they are rejected with a polite 3-strike warning and blacklisted on strike 3.

-- ============================================================================
-- PART 1: Teacher Subject Filtering for Document Templates
-- ============================================================================

alter table public.document_templates
  add column if not exists target_subjects text[] not null default '{}'::text[];

create index if not exists idx_doc_templates_subjects
  on public.document_templates using gin (target_subjects);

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
    'title_tg', c.title_tg,
    'title_ru', c.title_ru,
    'icon', c.icon,
    'sort_order', c.sort_order,
    'is_active', c.is_active,
    'updated_at', c.updated_at
  ) order by c.sort_order, c.created_at), '[]'::jsonb)
  into cats from public.document_categories c;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'category_id', s.category_id,
    'title_tg', s.title_tg,
    'title_ru', s.title_ru,
    'sort_order', s.sort_order,
    'is_active', s.is_active,
    'updated_at', s.updated_at
  ) order by s.sort_order, s.created_at), '[]'::jsonb)
  into subs from public.document_subcategories s;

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
    'version', t.version,
    'doc_format', t.doc_format,
    'storage_path', t.storage_path,
    'pdf_storage_path', t.pdf_storage_path,
    'pdf_size_bytes', t.pdf_size_bytes,
    'content_json', t.content_json,
    'sort_order', t.sort_order,
    'updated_at', t.updated_at
  ) order by t.sort_order, t.created_at), '[]'::jsonb)
  into tpls from public.document_templates t;

  return jsonb_build_object(
    'categories', cats,
    'subcategories', subs,
    'templates', tpls
  );
end;
$$;

drop function if exists public.admin_upsert_document_template(
  uuid, uuid, uuid, text[], text, text, text, text, jsonb, text, text, text, text, boolean, text, integer, text, jsonb, text, text, integer
);

create or replace function public.admin_upsert_document_template(
  p_id uuid default null,
  p_category_id uuid default null,
  p_subcategory_id uuid default null,
  p_position_codes text[] default '{}'::text[],
  p_title_tg text default '',
  p_title_ru text default '',
  p_description_tg text default '',
  p_page_orientation text default 'portrait',
  p_page_margins_mm jsonb default '{"top":20,"right":15,"bottom":20,"left":30}'::jsonb,
  p_lang text default 'both',
  p_school_type_filter text default 'all',
  p_shift_filter text default 'all',
  p_edit_mode text default 'full',
  p_strict_native_only boolean default false,
  p_status text default 'published',
  p_sort_order integer default 100,
  p_storage_path text default '',
  p_content_json jsonb default '{}'::jsonb,
  p_doc_format text default 'word',
  p_pdf_storage_path text default '',
  p_pdf_size_bytes integer default 0,
  p_target_subjects text[] default '{}'::text[]
) returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  t_tg text := left(btrim(coalesce(p_title_tg, '')), 180);
  t_ru text := left(btrim(coalesce(p_title_ru, '')), 180);
  desc_tg text := left(btrim(coalesce(p_description_tg, '')), 500);
  orient text := case when p_page_orientation = 'landscape' then 'landscape' else 'portrait' end;
  lng text := case when p_lang in ('tg', 'ru', 'both') then p_lang else 'both' end;
  emode text := case when p_edit_mode = 'fields_only' then 'fields_only' else 'full' end;
  st text := case when p_status = 'draft' then 'draft' else 'published' end;
  dfmt text := case when p_doc_format = 'pdf' then 'pdf' else 'word' end;
  pos_clean text[] := '{}'::text[];
  cat_pos text[] := '{}'::text[];
  effective_pos text[] := '{}'::text[];
  subj_clean text[] := '{}'::text[];
  margins jsonb;
  pdf_sz integer := greatest(0, coalesce(p_pdf_size_bytes, 0));
  out_id uuid;
begin
  if not smartmaktab_private.has_admin_permission('documents') then
    raise exception 'super_admin required' using errcode = '42501';
  end if;
  if t_tg = '' or p_category_id is null or p_subcategory_id is null then
    raise exception 'template title, category, and subcategory required' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.document_subcategories s
    where s.id = p_subcategory_id and s.category_id = p_category_id
  ) then
    raise exception 'subcategory does not belong to category' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct lower(btrim(val)) order by lower(btrim(val))), '{}'::text[])
  into pos_clean
  from unnest(coalesce(p_position_codes, '{}'::text[])) as val
  where val is not null and btrim(val) <> '';

  select coalesce(c.position_codes, '{}'::text[])
  into cat_pos
  from public.document_categories c
  where c.id = p_category_id;

  if array_length(pos_clean, 1) is not null then
    effective_pos := pos_clean;
  else
    effective_pos := coalesce(cat_pos, '{}'::text[]);
  end if;

  select coalesce(array_agg(distinct lower(btrim(val)) order by lower(btrim(val))), '{}'::text[])
  into subj_clean
  from unnest(coalesce(p_target_subjects, '{}'::text[])) as val
  where val is not null and btrim(val) <> '';

  if 'school-teacher' = any(effective_pos) and array_length(subj_clean, 1) is null then
    raise exception 'teacher subject required' using errcode = '22023';
  end if;

  if not ('school-teacher' = any(effective_pos)) then
    subj_clean := '{}'::text[];
  end if;

  margins := jsonb_build_object(
    'top', greatest(5, least(50, coalesce((p_page_margins_mm ->> 'top')::numeric, 20))),
    'right', greatest(5, least(50, coalesce((p_page_margins_mm ->> 'right')::numeric, 15))),
    'bottom', greatest(5, least(50, coalesce((p_page_margins_mm ->> 'bottom')::numeric, 20))),
    'left', greatest(5, least(50, coalesce((p_page_margins_mm ->> 'left')::numeric, 30)))
  );

  if p_id is not null and exists (select 1 from public.document_templates where id = p_id) then
    update public.document_templates
    set category_id = p_category_id,
        subcategory_id = p_subcategory_id,
        position_codes = pos_clean,
        target_subjects = subj_clean,
        title_tg = t_tg,
        title_ru = t_ru,
        description_tg = desc_tg,
        page_orientation = orient,
        page_margins_mm = margins,
        lang = lng,
        school_type_filter = coalesce(nullif(btrim(p_school_type_filter), ''), 'all'),
        shift_filter = coalesce(nullif(btrim(p_shift_filter), ''), 'all'),
        edit_mode = emode,
        strict_native_only = coalesce(p_strict_native_only, false),
        status = st,
        sort_order = coalesce(p_sort_order, 100),
        doc_format = dfmt,
        storage_path = coalesce(p_storage_path, storage_path),
        pdf_storage_path = case when dfmt = 'pdf' then coalesce(nullif(p_pdf_storage_path, ''), pdf_storage_path) else '' end,
        pdf_size_bytes = case when dfmt = 'pdf' then (case when pdf_sz > 0 then pdf_sz else pdf_size_bytes end) else 0 end,
        content_json = case when dfmt = 'pdf' then '{}'::jsonb else coalesce(p_content_json, '{}'::jsonb) end,
        version = version + 1,
        updated_at = now()
    where id = p_id
    returning id into out_id;
  else
    insert into public.document_templates (
      category_id, subcategory_id, position_codes, target_subjects, title_tg, title_ru, description_tg,
      page_orientation, page_margins_mm, lang, school_type_filter, shift_filter,
      edit_mode, strict_native_only, status, sort_order, doc_format,
      storage_path, pdf_storage_path, pdf_size_bytes, content_json, created_by
    ) values (
      p_category_id, p_subcategory_id, pos_clean, subj_clean, t_tg, t_ru, desc_tg,
      orient, margins, lng,
      coalesce(nullif(btrim(p_school_type_filter), ''), 'all'),
      coalesce(nullif(btrim(p_shift_filter), ''), 'all'),
      emode, coalesce(p_strict_native_only, false), st, coalesce(p_sort_order, 100), dfmt,
      coalesce(p_storage_path, ''),
      case when dfmt = 'pdf' then coalesce(p_pdf_storage_path, '') else '' end,
      case when dfmt = 'pdf' then pdf_sz else 0 end,
      case when dfmt = 'pdf' then '{}'::jsonb else coalesce(p_content_json, '{}'::jsonb) end,
      actor_id
    ) returning id into out_id;
  end if;

  return out_id;
end;
$$;

revoke all on function public.admin_upsert_document_template(
  uuid, uuid, uuid, text[], text, text, text, text, jsonb, text, text, text, text, boolean, text, integer, text, jsonb, text, text, integer, text[]
) from public, anon;

grant execute on function public.admin_upsert_document_template(
  uuid, uuid, uuid, text[], text, text, text, text, jsonb, text, text, text, text, boolean, text, integer, text, jsonb, text, text, integer, text[]
) to authenticated;

drop function if exists public.get_position_document_library(text, uuid);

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

  -- Collect teacher's active subject codes from explicit client parameter and saved profile JSON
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
      or coalesce(array_length(t.target_subjects, 1), 0) = 0
      or (coalesce(array_length(teacher_subjects, 1), 0) > 0 and t.target_subjects && teacher_subjects)
    )
    and (t.school_type_filter = 'all' or school_type = 'all' or lower(t.school_type_filter) = lower(school_type))
    and (t.shift_filter = 'all' or school_shifts = 'all' or t.shift_filter = school_shifts);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'position_codes', c.position_codes,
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
        and exists (
          select 1 from jsonb_array_elements(tpls) tp
          where (tp ->> 'category_id')::uuid = c.id
        )
      )
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'category_id', s.category_id,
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
    'autofill', jsonb_build_object(
      'organization', case when org_row.id is null then '{}'::jsonb else jsonb_build_object(
        'id', org_row.id,
        'name', org_row.name,
        'kind', org_row.kind,
        'authority_tier', org_row.authority_tier,
        'region_name', coalesce(org_row.region_name, ''),
        'district_name', coalesce(org_row.district_name, ''),
        'jamoat_name', coalesce(org_row.jamoat_name, ''),
        'village_name', coalesce(org_row.village_name, ''),
        'school_code', coalesce(org_row.school_code, ''),
        'institution_type', school_type,
        'institution_shifts', school_shifts
      ) end,
      'director', jsonb_build_object(
        'full_name', coalesce(dir_name, ''),
        'phone', coalesce(dir_phone, '')
      ),
      'user', jsonb_build_object(
        'full_name', coalesce(prof_row.full_name, ''),
        'position_code', pos_clean,
        'birth_date', coalesce(prof_row.profile_details ->> 'birthDate', ''),
        'phone', coalesce(prof_row.profile_details ->> 'phone', ''),
        'custom_method_name', coalesce(mem_row.custom_method_name, ''),
        'teacher_subjects', to_jsonb(teacher_subjects)
      ),
      'stats', jsonb_build_object(
        'students_total', stu_total,
        'students_boys', stu_boys,
        'students_girls', stu_girls,
        'students', stu_sample,
        'workloads', wk_sample
      )
    )
  );
end;
$$;

revoke all on function public.get_position_document_library(text, uuid, text[]) from public, anon;
grant execute on function public.get_position_document_library(text, uuid, text[]) to authenticated;

-- ============================================================================
-- PART 2: Strict Payment Receipt Recipient (907972295) & DC City Status Control
-- ============================================================================

alter table public.payment_fraud_strikes
  drop constraint if exists payment_fraud_strikes_reason_check;

alter table public.payment_fraud_strikes
  add constraint payment_fraud_strikes_reason_check
  check (reason in ('duplicate_other_user', 'before_account_created', 'wrong_recipient', 'manual_admin'));

-- Remove any pending submission that was NOT sent to our official number 907972295
delete from public.payment_submissions
where status = 'pending'
  and right(regexp_replace(coalesce(recipient_account, ''), '\D', '', 'g'), 9) <> '907972295';

create or replace function public.submit_payment_receipt_v2(
  p_org_id uuid,
  p_receipt_hash text,
  p_provider_code text default 'dcity',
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
  actor_login text := '';
  hash_clean text := lower(btrim(coalesce(p_receipt_hash, '')));
  tx_clean text := nullif(upper(regexp_replace(btrim(coalesce(p_transaction_id, '')), '\s+', '', 'g')), '');
  recip_digits text := regexp_replace(coalesce(p_recipient_account, ''), '\D', '', 'g');
  recip_last9 text := case when length(recip_digits) >= 9 then right(recip_digits, 9) else null end;
  recip_clean text := case
    when length(recip_digits) = 9 then '992' || recip_digits
    when length(recip_digits) between 10 and 15 then recip_digits
    else null
  end;
  sender_clean text := nullif(left(btrim(coalesce(p_sender_account, '')), 64), '');
  prov_clean text := lower(coalesce(nullif(btrim(p_provider_code), ''), 'dcity'));
  chosen_plan text := coalesce(nullif(btrim(p_plan_code), ''), 'trial_10');
  pos_clean text := nullif(btrim(coalesce(p_primary_position, '')), '');
  extras_clean text[] := '{}'::text[];
  aliya_flag boolean := coalesce(p_include_aliya, false);
  pack_clean integer := greatest(0, least(10, coalesce(p_storage_pack_count, 0)));
  months_clean integer := case
    when p_months in (1, 3, 6, 9, 12) then p_months
    else 1
  end;
  discount_pct numeric(5, 2) := case months_clean
    when 3 then 3
    when 6 then 5
    when 9 then 10
    when 12 then 15
    else 0
  end;
  ocr_source text := coalesce(p_ocr_payload ->> 'source', 'manual');
  ocr_txt text := coalesce(p_ocr_text, '');
  is_dcity_receipt boolean := false;
  status_ok boolean := coalesce(p_status_confirmed, false);
  plan_row public.subscription_plans%rowtype;
  expected_recipient text := '992907972295';
  expected_last9 text := '907972295';
  pos_row public.role_tariffs%rowtype;
  dup_row public.payment_submissions%rowtype;
  other_login_raw text := '';
  other_login_masked text := '';
  acct_opened_at timestamptz;
  min_mem_ts timestamptz;
  already_struck_hash boolean := false;
  next_strikes integer;
  now_blacklisted boolean := false;
  extra_sum numeric(10, 2) := 0;
  aliya_fee numeric(10, 2) := case when aliya_flag then 30 else 0 end;
  pack_fee numeric(10, 2) := pack_clean * 10;
  monthly_amount numeric(10, 2) := 0;
  required_amount numeric(10, 2) := 0;
  overpaid_val numeric(10, 2) := 0;
  required_days integer := months_clean * 30;
  required_devices integer := 2;
  auto_verified boolean := false;
  enriched_payload jsonb;
  existing_exp timestamptz;
  base_ts timestamptz;
  mem_exp timestamptz;
  mem_base timestamptz;
  final_exp timestamptz := null;
  output uuid;
begin
  if actor_id is null or p_org_id is null then
    raise exception 'payment submission denied' using errcode = '42501';
  end if;
  if hash_clean !~ '^[a-f0-9]{64}$' then
    raise exception 'invalid receipt hash' using errcode = '22023';
  end if;

  insert into public.user_profiles (user_id, full_name, preferred_lang)
  values (actor_id, '', 'tg')
  on conflict (user_id) do nothing;

  select * into actor_prof from public.user_profiles where user_id = actor_id for update;
  actor_login := coalesce(nullif(btrim(actor_prof.login_name), ''), actor_id::text);

  if actor_prof.is_blacklisted then
    return jsonb_build_object(
      'ok', false,
      'code', 'account_blacklisted',
      'strike_count', greatest(3, actor_prof.fraud_strike_count),
      'blacklisted', true,
      'reason', actor_prof.blacklist_reason
    );
  end if;

  if not smartmaktab_private.can_write_school(p_org_id)
     and not exists (
       select 1 from public.school_memberships m
       where m.user_id = actor_id and m.organization_id = p_org_id and m.account_active = true
     ) then
    raise exception 'payment submission denied' using errcode = '42501';
  end if;

  select * into plan_row from public.subscription_plans where code = chosen_plan and is_active = true;
  if not found then
    select * into plan_row from public.subscription_plans where is_active = true order by updated_at desc limit 1;
  end if;

  if plan_row.recipient_account is not null and length(regexp_replace(plan_row.recipient_account, '\D', '', 'g')) >= 9 then
    expected_recipient := regexp_replace(plan_row.recipient_account, '\D', '', 'g');
    expected_last9 := right(expected_recipient, 9);
  end if;

  -- GATE 1: Foreign / non-official recipient number -> NEVER accept as pending; warn politely & strike (3 strikes = blacklist)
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

  -- GATE 2: Missing / unreadable recipient -> strictly reject (never queue as pending)
  if recip_last9 is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'missing_recipient',
      'expected_recipient', expected_recipient
    );
  end if;

  -- GATE 3: Strict status confirmation check (especially DC City "Статус: Успешный")
  is_dcity_receipt := (
    prov_clean in ('dcity', 'dushanbe_city')
    or ocr_txt ~* '(душанбе\s+сити|dushanbe\s+city|510022404|\bdc\s+city\b)'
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

  -- GATE 6: Calculate tariff & save valid submission (recipient == 907972295 & status confirmed)
  if pos_clean is not null then
    select * into pos_row from public.role_tariffs where position_code = pos_clean and is_active = true;
    if found then
      select coalesce(array_agg(distinct val order by val), '{}'::text[])
      into extras_clean
      from unnest(coalesce(p_extra_positions, '{}'::text[])) as val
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

  if required_amount > 0 and coalesce(p_amount_declared, 0) > required_amount then
    overpaid_val := round(p_amount_declared - required_amount, 2);
  end if;

  if ocr_source in ('ocr_space', 'pdf_text')
     and status_ok = true
     and tx_clean is not null
     and recip_last9 = expected_last9
     and coalesce(p_amount_declared, 0) >= required_amount then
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
    'sender_account', sender_clean,
    'receipt_paid_at', p_receipt_paid_at
  );

  -- Keep only the single latest receipt image per user (Stage 6 storage optimization)
  if p_receipt_image_data is not null and length(p_receipt_image_data) > 0 and length(p_receipt_image_data) <= 450000 then
    update public.payment_submissions
       set receipt_image_data = null
     where submitted_by = actor_id
       and receipt_image_data is not null;
  end if;

  insert into public.payment_submissions (
    organization_id, submitted_by, provider_code, receipt_hash, amount_declared, expected_amount, overpaid_amount, currency,
    ocr_text, ocr_confidence, ocr_payload, transaction_id, recipient_account, sender_account, receipt_paid_at,
    status_confirmed, plan_code, include_aliya, storage_pack_count, receipt_image_data,
    status, review_note, reviewed_by, reviewed_at
  ) values (
    p_org_id, actor_id, prov_clean, hash_clean, p_amount_declared, required_amount, overpaid_val, upper(coalesce(nullif(btrim(p_currency), ''), 'TJS')),
    left(ocr_txt, 12000), p_ocr_confidence, enriched_payload,
    tx_clean, recip_clean, sender_clean, p_receipt_paid_at,
    status_ok, chosen_plan, aliya_flag, pack_clean,
    case when p_receipt_image_data is not null and length(p_receipt_image_data) <= 450000 then p_receipt_image_data else null end,
    case when auto_verified then 'verified' else 'pending' end,
    case when auto_verified then 'auto_verified_ocr' else '' end,
    case when auto_verified then actor_id else null end,
    case when auto_verified then now() else null end
  ) returning id into output;

  if auto_verified then
    select expires_at into existing_exp from public.school_licenses where organization_id = p_org_id;
    base_ts := greatest(now(), coalesce(existing_exp, now()));
    final_exp := base_ts + make_interval(days => required_days);

    perform smartmaktab_private.upsert_org_license_internal(
      p_org_id, 'active', chosen_plan, final_exp, 30, 'auto_verified_ocr',
      1, greatest(1, 1 + coalesce(array_length(extras_clean, 1), 0)), required_devices, actor_id
    );

    select subscription_expires_at into mem_exp
    from public.school_memberships where user_id = actor_id and organization_id = p_org_id;
    mem_base := greatest(now(), coalesce(mem_exp, now()));
    final_exp := mem_base + make_interval(days => required_days);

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
          when aliya_flag then greatest(coalesce(aliya_expires_at, now()), now()) + make_interval(days => required_days)
          else aliya_expires_at
        end,
        storage_pack_count = greatest(storage_pack_count, pack_clean),
        storage_pack_expires_at = case
          when pack_clean > 0 then greatest(coalesce(storage_pack_expires_at, now()), now()) + make_interval(days => required_days)
          else storage_pack_expires_at
        end,
        subscription_status = 'active',
        subscription_months = months_clean,
        subscription_expires_at = final_exp
    where user_id = actor_id and organization_id = p_org_id;

    perform smartmaktab_private.push_payment_approval_notifications(
      actor_id, p_org_id, final_exp, p_amount_declared, required_amount, output
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'submission_id', output,
    'status', case when auto_verified then 'verified' else 'pending' end,
    'expected_amount', required_amount,
    'amount_declared', p_amount_declared,
    'overpaid_amount', overpaid_val,
    'expires_at', final_exp
  );
end;
$$;

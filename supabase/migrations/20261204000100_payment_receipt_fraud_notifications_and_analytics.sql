-- ============================================================================
-- Stage 5: End-to-End Payment Receipt Flow, Anti-Fraud (3-Strike Blacklist),
-- Bell Notifications (Approval + >2 TJS Overpayment), and Admin Revenue Analytics
-- ============================================================================

-- 1. Extend payment_submissions & user_profiles
alter table public.payment_submissions
  add column if not exists sender_account text,
  add column if not exists receipt_paid_at timestamptz,
  add column if not exists expected_amount numeric(10, 2),
  add column if not exists overpaid_amount numeric(10, 2) not null default 0,
  add column if not exists receipt_image_data text;

alter table public.user_profiles
  add column if not exists fraud_strike_count integer not null default 0,
  add column if not exists is_blacklisted boolean not null default false,
  add column if not exists blacklisted_at timestamptz,
  add column if not exists blacklist_reason text not null default '';

-- 2. Fraud strikes audit log
create table if not exists public.payment_fraud_strikes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  organization_id uuid references public.organizations(id) on delete set null,
  login_name text not null default '',
  receipt_hash text not null default '',
  transaction_id text,
  sender_account text,
  reason text not null check (reason in ('duplicate_other_user', 'before_account_created', 'manual_admin')),
  matched_user_id uuid,
  matched_user_login text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists payment_fraud_strikes_user_idx
  on public.payment_fraud_strikes(user_id, created_at desc);

alter table public.payment_fraud_strikes enable row level security;
revoke all on public.payment_fraud_strikes from public, anon, authenticated;
grant select on public.payment_fraud_strikes to authenticated;

drop policy if exists payment_fraud_strikes_admin_select on public.payment_fraud_strikes;
create policy payment_fraud_strikes_admin_select on public.payment_fraud_strikes
  for select to authenticated
  using (smartmaktab_private.has_admin_permission('payments', null) or smartmaktab_private.has_admin_permission('roles', null));

-- 3. User notifications table (Bell notifications for all users)
create table if not exists public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  organization_id uuid references public.organizations(id) on delete cascade,
  kind text not null default 'info',
  title_tg text not null default '',
  title_ru text not null default '',
  body_tg text not null default '',
  body_ru text not null default '',
  meta jsonb not null default '{}'::jsonb,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists user_notifications_user_idx
  on public.user_notifications(user_id, is_read, created_at desc);

alter table public.user_notifications enable row level security;
revoke all on public.user_notifications from public, anon, authenticated;
grant select, update on public.user_notifications to authenticated;

drop policy if exists user_notifications_own_select on public.user_notifications;
create policy user_notifications_own_select on public.user_notifications
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists user_notifications_own_update on public.user_notifications;
create policy user_notifications_own_update on public.user_notifications
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- 4. Internal helpers (bypass super_admin check safely inside trusted RPCs)
create or replace function smartmaktab_private.upsert_org_license_internal(
  p_org_id uuid,
  p_status text,
  p_plan_code text,
  p_expires_at timestamptz,
  p_grace_days integer default 30,
  p_notes text default '',
  p_max_accounts integer default 1,
  p_max_positions_per_account integer default 1,
  p_default_max_devices integer default 2,
  p_actor_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  output uuid;
begin
  insert into public.school_licenses (
    organization_id, status, plan_code, expires_at, grace_days, notes,
    max_accounts, max_positions_per_account, default_max_devices, updated_by, updated_at
  ) values (
    p_org_id,
    coalesce(nullif(btrim(p_status), ''), 'active'),
    coalesce(nullif(btrim(p_plan_code), ''), 'standard'),
    p_expires_at,
    greatest(0, least(90, coalesce(p_grace_days, 30))),
    left(coalesce(p_notes, ''), 400),
    greatest(1, least(1000, coalesce(p_max_accounts, 1))),
    greatest(1, least(20, coalesce(p_max_positions_per_account, 1))),
    greatest(1, least(40, coalesce(p_default_max_devices, 2))),
    p_actor_id,
    now()
  )
  on conflict (organization_id) do update
    set status = excluded.status,
        plan_code = excluded.plan_code,
        expires_at = greatest(coalesce(public.school_licenses.expires_at, excluded.expires_at), excluded.expires_at),
        grace_days = excluded.grace_days,
        notes = excluded.notes,
        max_accounts = greatest(public.school_licenses.max_accounts, excluded.max_accounts),
        max_positions_per_account = greatest(public.school_licenses.max_positions_per_account, excluded.max_positions_per_account),
        default_max_devices = greatest(public.school_licenses.default_max_devices, excluded.default_max_devices),
        updated_by = coalesce(excluded.updated_by, public.school_licenses.updated_by),
        offline_token_version = public.school_licenses.offline_token_version + 1,
        updated_at = now()
  returning id into output;
  return output;
end;
$$;

create or replace function smartmaktab_private.mask_user_login(p_login text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  clean text := btrim(coalesce(p_login, ''));
  handle text;
begin
  if clean = '' then return 'корбари дигар'; end if;
  handle := regexp_replace(clean, '@login\.smartmaktab\.tj$', '', 'i');
  if position('@' in handle) > 1 then
    handle := split_part(handle, '@', 1);
  end if;
  if char_length(handle) <= 3 then
    return left(handle, 1) || '***';
  end if;
  return left(handle, 2) || '***' || right(handle, 2);
end;
$$;

create or replace function smartmaktab_private.push_payment_approval_notifications(
  p_user_id uuid,
  p_org_id uuid,
  p_expires_at timestamptz,
  p_amount_declared numeric,
  p_expected_amount numeric,
  p_payment_id uuid default null
) returns void
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  exp_str text := to_char(coalesce(p_expires_at, now() + interval '30 days') at time zone 'UTC' + interval '5 hours', 'DD.MM.YYYY');
  overpaid numeric := round(coalesce(p_amount_declared, 0) - coalesce(p_expected_amount, 0), 2);
  overpaid_txt text;
begin
  if p_user_id is null then return; end if;

  insert into public.user_notifications (
    user_id, organization_id, kind, title_tg, title_ru, body_tg, body_ru, meta
  ) values (
    p_user_id,
    p_org_id,
    'payment_approved',
    'Чеки шумо тасдиқ шуд!',
    'Ваш чек одобрен!',
    'Чеки шумо тасдиқ шуд, ташаккур ки бо мо ҳастед! Шумо метавонед дар бораи пардохт то ' || exp_str || ' фаромӯш кунед.',
    'Ваш чек одобрен, спасибо что вы с нами! Вы можете забыть об оплате до ' || exp_str || '.',
    jsonb_build_object('payment_id', p_payment_id, 'expires_at', p_expires_at, 'expires_date', exp_str)
  );

  if coalesce(p_expected_amount, 0) > 0 and overpaid > 2 then
    overpaid_txt := trim(to_char(overpaid, 'FM999990.##'));
    insert into public.user_notifications (
      user_id, organization_id, kind, title_tg, title_ru, body_tg, body_ru, meta
    ) values (
      p_user_id,
      p_org_id,
      'payment_overpaid',
      'Пардохти зиёдатӣ (+' || overpaid_txt || ' сомонӣ)',
      'Переплата по тарифу (+' || overpaid_txt || ' сомони)',
      'Корбари муҳтарам, шумо ' || overpaid_txt || ' сомонӣ зиёдтар аз арзиши тариф ирсол кардед. Агар хоҳед фарқиятро баргардонед, ба рақами 907 972295 занг занед.',
      'Уважаемый пользователь, вы отправили на ' || overpaid_txt || ' сомони больше стоимости тарифа. Если хотите вернуть разницу, позвоните по номеру 907 972295.',
      jsonb_build_object('payment_id', p_payment_id, 'overpaid_tjs', overpaid, 'expected_tjs', p_expected_amount, 'paid_tjs', p_amount_declared, 'refund_phone', '907 972295')
    );
  end if;
end;
$$;

revoke all on function
  smartmaktab_private.upsert_org_license_internal(uuid, text, text, timestamptz, integer, text, integer, integer, integer, uuid),
  smartmaktab_private.mask_user_login(text),
  smartmaktab_private.push_payment_approval_notifications(uuid, uuid, timestamptz, numeric, numeric, uuid)
from public, anon, authenticated;

-- 5. Fix legacy submit_payment_receipt (preserves UUID return type for backward compatibility)
create or replace function public.submit_payment_receipt(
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
  p_status_confirmed boolean default false,
  p_plan_code text default 'trial_10',
  p_primary_position text default null,
  p_extra_positions text[] default '{}'::text[],
  p_include_aliya boolean default false,
  p_months integer default 1,
  p_storage_pack_count integer default 0
) returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  hash_clean text := lower(btrim(coalesce(p_receipt_hash, '')));
  prov_clean text := lower(coalesce(nullif(btrim(p_provider_code), ''), 'manual'));
  tx_clean text := nullif(regexp_replace(upper(btrim(coalesce(p_transaction_id, ''))), '[^A-Z0-9-]', '', 'g'), '');
  digits text := regexp_replace(coalesce(p_recipient_account, ''), '\D', '', 'g');
  recip_clean text := case
    when length(digits) = 9 then '992' || digits
    when length(digits) >= 10 then digits
    else null
  end;
  months_clean integer := case
    when coalesce(p_months, 1) in (1, 3, 6, 9, 12) then coalesce(p_months, 1)
    else 1
  end;
  discount_pct numeric := case months_clean
    when 3 then 3
    when 6 then 5
    when 9 then 10
    when 12 then 15
    else 0
  end;
  plan_row public.subscription_plans%rowtype;
  pos_clean text := nullif(lower(btrim(coalesce(p_primary_position, ''))), '');
  pos_row public.role_tariffs%rowtype;
  extras_clean text[] := '{}'::text[];
  extra_sum numeric := 0;
  aliya_flag boolean := coalesce(p_include_aliya, false);
  aliya_fee numeric := case when aliya_flag then 30.00 else 0.00 end;
  pack_clean integer := greatest(0, least(20, coalesce(p_storage_pack_count, 0)));
  pack_fee numeric := pack_clean * 10.00;
  monthly_amount numeric := 0;
  required_amount numeric := 0;
  overpaid_val numeric := 0;
  required_days integer := case months_clean when 12 then 365 else months_clean * 30 end;
  required_devices integer := 2;
  chosen_plan text := coalesce(nullif(btrim(p_plan_code), ''), 'trial_10');
  ocr_source text := coalesce(p_ocr_payload ->> 'source', '');
  enriched_payload jsonb;
  auto_verified boolean := false;
  existing_exp timestamptz;
  base_ts timestamptz;
  mem_exp timestamptz;
  mem_base timestamptz;
  new_exp timestamptz;
  output uuid;
begin
  if actor_id is null or p_org_id is null
     or (
       not smartmaktab_private.can_write_school(p_org_id)
       and not exists (
         select 1 from public.school_memberships m
         where m.user_id = actor_id and m.organization_id = p_org_id and m.account_active = true
       )
     ) then
    raise exception 'payment submission denied' using errcode = '42501';
  end if;
  if hash_clean !~ '^[a-f0-9]{64}$' then
    raise exception 'invalid receipt hash' using errcode = '22023';
  end if;

  select * into plan_row from public.subscription_plans where code = chosen_plan and is_active = true;
  if not found then
    select * into plan_row from public.subscription_plans where is_active = true order by updated_at desc limit 1;
  end if;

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
      where rt.position_code = any(extras_clean);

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

  if plan_row.recipient_account is not null
     and ocr_source = 'ocr_space'
     and p_status_confirmed = true
     and tx_clean is not null
     and recip_clean = plan_row.recipient_account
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
    'expected_days', required_days
  );

  insert into public.payment_submissions (
    organization_id, submitted_by, provider_code, receipt_hash, amount_declared, expected_amount, overpaid_amount, currency,
    ocr_text, ocr_confidence, ocr_payload, transaction_id, recipient_account, status_confirmed, plan_code,
    include_aliya, storage_pack_count, status, review_note, reviewed_by, reviewed_at
  ) values (
    p_org_id, actor_id, prov_clean, hash_clean, p_amount_declared, required_amount, overpaid_val, upper(coalesce(nullif(btrim(p_currency), ''), 'TJS')),
    left(coalesce(p_ocr_text, ''), 12000), p_ocr_confidence, enriched_payload,
    tx_clean, recip_clean, coalesce(p_status_confirmed, false), chosen_plan,
    aliya_flag, pack_clean,
    case when auto_verified then 'verified' else 'pending' end,
    case when auto_verified then 'auto_verified_ocr' else '' end,
    case when auto_verified then actor_id else null end,
    case when auto_verified then now() else null end
  ) returning id into output;

  if auto_verified then
    select expires_at into existing_exp from public.school_licenses where organization_id = p_org_id;
    base_ts := greatest(now(), coalesce(existing_exp, now()));
    new_exp := base_ts + make_interval(days => required_days);

    perform smartmaktab_private.upsert_org_license_internal(
      p_org_id, 'active', chosen_plan, new_exp, 30, 'auto_verified_ocr',
      1, greatest(1, 1 + coalesce(array_length(extras_clean, 1), 0)), required_devices, actor_id
    );

    select subscription_expires_at into mem_exp
    from public.school_memberships where user_id = actor_id and organization_id = p_org_id;
    mem_base := greatest(now(), coalesce(mem_exp, now()));
    new_exp := mem_base + make_interval(days => required_days);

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
        subscription_expires_at = new_exp
    where user_id = actor_id and organization_id = p_org_id;

    perform smartmaktab_private.push_payment_approval_notifications(
      actor_id, p_org_id, new_exp, p_amount_declared, required_amount, output
    );
  end if;

  return output;
end;
$$;

-- 6. Rich submit_payment_receipt_v2 with Duplicate/Cross-User/Pre-Account Anti-Fraud & 3-Strike Blacklist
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
  actor_login text := '';
  acct_opened_at timestamptz;
  min_mem_ts timestamptz;
  hash_clean text := lower(btrim(coalesce(p_receipt_hash, '')));
  prov_clean text := lower(coalesce(nullif(btrim(p_provider_code), ''), 'manual'));
  tx_clean text := nullif(regexp_replace(upper(btrim(coalesce(p_transaction_id, ''))), '[^A-Z0-9-]', '', 'g'), '');
  digits text := regexp_replace(coalesce(p_recipient_account, ''), '\D', '', 'g');
  recip_clean text := case
    when length(digits) = 9 then '992' || digits
    when length(digits) >= 10 then digits
    else null
  end;
  sender_clean text := nullif(left(btrim(coalesce(p_sender_account, '')), 80), '');
  months_clean integer := case
    when coalesce(p_months, 1) in (1, 3, 6, 9, 12) then coalesce(p_months, 1)
    else 1
  end;
  discount_pct numeric := case months_clean
    when 3 then 3
    when 6 then 5
    when 9 then 10
    when 12 then 15
    else 0
  end;
  dup_row public.payment_submissions%rowtype;
  other_login_raw text := '';
  other_login_masked text := '';
  next_strikes integer := 0;
  now_blacklisted boolean := false;
  plan_row public.subscription_plans%rowtype;
  pos_clean text := nullif(lower(btrim(coalesce(p_primary_position, ''))), '');
  pos_row public.role_tariffs%rowtype;
  extras_clean text[] := '{}'::text[];
  extra_sum numeric := 0;
  aliya_flag boolean := coalesce(p_include_aliya, false);
  aliya_fee numeric := case when aliya_flag then 30.00 else 0.00 end;
  pack_clean integer := greatest(0, least(20, coalesce(p_storage_pack_count, 0)));
  pack_fee numeric := pack_clean * 10.00;
  monthly_amount numeric := 0;
  required_amount numeric := 0;
  overpaid_val numeric := 0;
  required_days integer := case months_clean when 12 then 365 else months_clean * 30 end;
  required_devices integer := 2;
  chosen_plan text := coalesce(nullif(btrim(p_plan_code), ''), 'trial_10');
  ocr_source text := coalesce(p_ocr_payload ->> 'source', '');
  enriched_payload jsonb;
  auto_verified boolean := false;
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

  -- Ensure profile row exists so strike tracking always works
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

  -- A) Check duplicate receipt (by file hash, transaction number, or exact provider+timestamp+amount)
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

  -- B) Check receipt timestamp predating account opening (allows delayed submission days after paying, rejects old receipts from before registration)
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

  -- C) Calculate tariff & save valid submission
  select * into plan_row from public.subscription_plans where code = chosen_plan and is_active = true;
  if not found then
    select * into plan_row from public.subscription_plans where is_active = true order by updated_at desc limit 1;
  end if;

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
      where rt.position_code = any(extras_clean);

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

  if plan_row.recipient_account is not null
     and ocr_source in ('ocr_space', 'pdf_text')
     and p_status_confirmed = true
     and tx_clean is not null
     and recip_clean = plan_row.recipient_account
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

  insert into public.payment_submissions (
    organization_id, submitted_by, provider_code, receipt_hash, amount_declared, expected_amount, overpaid_amount, currency,
    ocr_text, ocr_confidence, ocr_payload, transaction_id, recipient_account, sender_account, receipt_paid_at,
    status_confirmed, plan_code, include_aliya, storage_pack_count, receipt_image_data,
    status, review_note, reviewed_by, reviewed_at
  ) values (
    p_org_id, actor_id, prov_clean, hash_clean, p_amount_declared, required_amount, overpaid_val, upper(coalesce(nullif(btrim(p_currency), ''), 'TJS')),
    left(coalesce(p_ocr_text, ''), 12000), p_ocr_confidence, enriched_payload,
    tx_clean, recip_clean, sender_clean, p_receipt_paid_at,
    coalesce(p_status_confirmed, false), chosen_plan, aliya_flag, pack_clean,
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

-- 7. Update admin_review_payment to push Bell approval & overpayment (>2 TJS) notifications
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
  org_reg text := null;
  base_ts timestamptz;
  existing_exp timestamptz;
  mem_exp timestamptz;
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
  if p_decision not in ('verified','rejected') or p_extend_days < 0 or p_extend_days > 3650 then
    raise exception 'invalid payment decision' using errcode = '22023';
  end if;
  select * into sub_row from public.payment_submissions where id = p_payment_id for update;
  if not found then raise exception 'payment not found' using errcode = '55000'; end if;
  select o.region_name into org_reg from public.organizations o where o.id = sub_row.organization_id;
  if not smartmaktab_private.has_admin_permission('payments', org_reg) then
    raise exception 'super_admin required' using errcode = '42501';
  end if;
  if sub_row.status <> 'pending' then raise exception 'payment already reviewed' using errcode = '55000'; end if;

  expected_amt := coalesce(sub_row.expected_amount, nullif((sub_row.ocr_payload ->> 'expected_amount_tjs')::numeric, 0), 0);

  update public.payment_submissions
  set status = p_decision,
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
    select * into cur_lic from public.school_licenses where organization_id = sub_row.organization_id;
    existing_exp := cur_lic.expires_at;
    base_ts := greatest(now(), coalesce(existing_exp, now()));
    final_exp := base_ts + make_interval(days => req_days);
    req_pos := nullif(btrim(coalesce(sub_row.ocr_payload ->> 'primary_position', '')), '');
    req_aliya := coalesce(sub_row.include_aliya, (sub_row.ocr_payload ->> 'include_aliya')::boolean, false);
    req_packs := greatest(0, coalesce(sub_row.storage_pack_count, (sub_row.ocr_payload ->> 'storage_pack_count')::integer, 0));
    select coalesce(array_agg(x), '{}'::text[])
    into req_extras
    from jsonb_array_elements_text(coalesce(sub_row.ocr_payload -> 'extra_positions', '[]'::jsonb)) as x
    where exists (select 1 from public.role_tariffs rt where rt.position_code = x);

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

    if sub_row.submitted_by is not null then
      select subscription_expires_at into mem_exp
      from public.school_memberships
      where user_id = sub_row.submitted_by and organization_id = sub_row.organization_id;
      mem_base := greatest(now(), coalesce(mem_exp, now()));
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
            when req_aliya then greatest(now(), coalesce(aliya_expires_at, now())) + make_interval(days => req_days)
            else aliya_expires_at
          end,
          storage_pack_count = greatest(storage_pack_count, req_packs),
          storage_pack_expires_at = case
            when req_packs > 0 then greatest(now(), coalesce(storage_pack_expires_at, now())) + make_interval(days => req_days)
            else storage_pack_expires_at
          end,
          subscription_status = 'active',
          subscription_months = req_months,
          subscription_expires_at = final_exp
      where user_id = sub_row.submitted_by
        and organization_id = sub_row.organization_id;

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

-- 8. Enforce blacklist check in claim_device_session & expose in get_my_workspace_context
create or replace function public.get_my_workspace_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  prof jsonb;
  roles jsonb;
  doc_quota jsonb;
  mgr_row public.admin_managers%rowtype;
begin
  if actor_id is null then raise exception 'authentication required' using errcode = '42501'; end if;
  select jsonb_build_object(
    'full_name', p.full_name,
    'preferred_lang', p.preferred_lang,
    'login_name', p.login_name,
    'profile_details', p.profile_details,
    'is_blacklisted', coalesce(p.is_blacklisted, false),
    'fraud_strike_count', coalesce(p.fraud_strike_count, 0),
    'blacklist_reason', coalesce(p.blacklist_reason, '')
  )
  into prof from public.user_profiles p where p.user_id = actor_id;

  doc_quota := smartmaktab_private.user_document_quota(actor_id);

  select * into mgr_row
  from public.admin_managers m
  where m.user_id = actor_id and m.is_active = true;

  select coalesce(jsonb_agg(jsonb_build_object(
    'membership_id', m.id,
    'organization_id', o.id,
    'organization_name', o.name,
    'organization_verification_status', o.verification_status,
    'kind', o.kind,
    'authority_tier', o.authority_tier,
    'region_name', o.region_name,
    'district_name', o.district_name,
    'jamoat_name', o.jamoat_name,
    'village_name', o.village_name,
    'school_code', o.school_code,
    'role', m.role,
    'primary_position', m.primary_position,
    'extra_positions', m.extra_positions,
    'max_extra_positions', m.max_extra_positions,
    'max_devices', m.max_devices,
    'account_active', m.account_active,
    'verification_status', m.verification_status,
    'verification_note', m.verification_note,
    'verified_at', m.verified_at,
    'requested_at', m.requested_at,
    'subscription_status', case
      when m.subscription_expires_at is not null and m.subscription_expires_at < now() then 'expired'
      else m.subscription_status
    end,
    'subscription_months', m.subscription_months,
    'subscription_expires_at', m.subscription_expires_at,
    'subscription_days_left', case
      when m.subscription_expires_at is null then null
      else greatest(0, ceil(extract(epoch from (m.subscription_expires_at - now())) / 86400.0)::integer)
    end,
    'aliya_enabled', m.aliya_enabled,
    'aliya_expires_at', m.aliya_expires_at,
    'storage_pack_count', m.storage_pack_count,
    'storage_pack_expires_at', m.storage_pack_expires_at,
    'custom_method_name', m.custom_method_name,
    'position_profiles', m.position_profiles,
    'active_devices_count', (
      select count(*)::integer from public.user_device_sessions ds
      where ds.user_id = m.user_id and ds.organization_id = m.organization_id and ds.is_active = true
    ),
    'active_mobile_count', (
      select count(*)::integer from public.user_device_sessions ds
      where ds.user_id = m.user_id and ds.organization_id = m.organization_id and ds.is_active = true and ds.device_kind = 'mobile'
    ),
    'active_desktop_count', (
      select count(*)::integer from public.user_device_sessions ds
      where ds.user_id = m.user_id and ds.organization_id = m.organization_id and ds.is_active = true and ds.device_kind = 'desktop'
    )
  ) order by o.name, o.id), '[]'::jsonb)
  into roles
  from public.school_memberships m
  join public.organizations o on o.id = m.organization_id
  where m.user_id = actor_id;

  return jsonb_build_object(
    'user_id', actor_id,
    'is_super_admin', smartmaktab_private.is_developer(),
    'is_admin_manager', (mgr_row.user_id is not null),
    'admin_permissions', case
      when smartmaktab_private.is_developer() then '["orgs","verifications","roles","licenses","plans","payments","documents","managers"]'::jsonb
      when mgr_row.user_id is not null then to_jsonb(coalesce(mgr_row.permissions, '{}'::text[]))
      else '[]'::jsonb
    end,
    'admin_region_scope', coalesce(mgr_row.region_scope, ''),
    'profile', coalesce(prof, jsonb_build_object('full_name', '', 'preferred_lang', 'tg', 'login_name', '', 'profile_details', '{}'::jsonb, 'is_blacklisted', false, 'fraud_strike_count', 0, 'blacklist_reason', '')),
    'document_quota', doc_quota,
    'memberships', roles
  );
end;
$$;
create or replace function public.claim_device_session(
  p_org_id uuid,
  p_device_id text,
  p_device_label text default '',
  p_cabinet_id text default null,
  p_device_kind text default 'desktop'
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  dev_clean text := btrim(coalesce(p_device_id, ''));
  cab_clean text := nullif(lower(btrim(coalesce(p_cabinet_id, ''))), '');
  kind_clean text := case
    when lower(btrim(coalesce(p_device_kind, ''))) = 'mobile' then 'mobile'
    else 'desktop'
  end;
  cab_group text;
  m_row public.school_memberships%rowtype;
  is_bl boolean := false;
  lic_status jsonb;
  already_active boolean := false;
  active_cnt integer := 0;
  active_kind_cnt integer := 0;
  active_mobile integer := 0;
  active_desktop integer := 0;
  pos_count integer := 1;
  effective_max integer := 2;
  per_kind_limit integer := 1;
  pos_allowed boolean := true;
begin
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_org_id is null or length(dev_clean) < 8 or length(dev_clean) > 128 then
    raise exception 'invalid device claim parameters' using errcode = '22023';
  end if;

  if smartmaktab_private.is_developer() then
    return jsonb_build_object(
      'allowed', true,
      'reason', 'super_admin',
      'device_kind', kind_clean,
      'max_devices', 40,
      'max_per_kind', 20,
      'active_devices', 0,
      'active_mobile', 0,
      'active_desktop', 0,
      'verification_status', 'verified'
    );
  end if;

  select coalesce(up.is_blacklisted, false) into is_bl
  from public.user_profiles up
  where up.user_id = actor_id;

  if is_bl then
    return jsonb_build_object('allowed', false, 'reason', 'account_blacklisted');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('sm-device-claim:' || actor_id::text || ':' || p_org_id::text, 0));

  select * into m_row
  from public.school_memberships
  where user_id = actor_id and organization_id = p_org_id;

  if not found or not m_row.account_active then
    return jsonb_build_object('allowed', false, 'reason', 'account_disabled');
  end if;

  if cab_clean is not null then
    if m_row.primary_position is not null then
      pos_allowed := (cab_clean = m_row.primary_position) or (cab_clean = any(m_row.extra_positions));
    else
      select group_code into cab_group from public.role_tariffs where position_code = cab_clean;
      pos_allowed := case m_row.role
        when 'school_admin' then cab_group = 'school'
        when 'director' then cab_group = 'school'
        when 'deputy' then cab_group = 'school' and cab_clean <> 'school-director'
        when 'teacher' then cab_clean in ('school-teacher','school-class-teacher','school-subject-room-head')
        when 'staff' then cab_group = 'school' and cab_clean <> 'school-director'
        when 'maorif' then cab_group in ('office','raesat')
        when 'authority_viewer' then cab_group in ('raesat','office')
        else false
      end;
    end if;

    if not pos_allowed then
      return jsonb_build_object(
        'allowed', false,
        'reason', 'position_not_allowed',
        'cabinet_id', cab_clean,
        'primary_position', m_row.primary_position,
        'extra_positions', m_row.extra_positions,
        'max_extra_positions', m_row.max_extra_positions,
        'verification_status', m_row.verification_status
      );
    end if;
  end if;

  lic_status := public.get_license_status(p_org_id);
  if (lic_status ->> 'configured')::boolean = true and (lic_status ->> 'access_allowed')::boolean = false then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'license_blocked',
      'license_status', lic_status ->> 'effective_status',
      'verification_status', m_row.verification_status
    );
  end if;

  pos_count := case
    when m_row.primary_position is not null then 1 + coalesce(array_length(m_row.extra_positions, 1), 0)
    else 1
  end;
  effective_max := greatest(1, coalesce(m_row.max_devices, pos_count * 2));
  per_kind_limit := greatest(1, ceil(effective_max / 2.0)::integer);

  select exists (
    select 1 from public.user_device_sessions
    where user_id = actor_id and organization_id = p_org_id and device_id = dev_clean and is_active = true
  ) into already_active;

  select
    count(*)::integer,
    count(*) filter (where device_kind = kind_clean)::integer,
    count(*) filter (where device_kind = 'mobile')::integer,
    count(*) filter (where device_kind = 'desktop')::integer
  into active_cnt, active_kind_cnt, active_mobile, active_desktop
  from public.user_device_sessions
  where user_id = actor_id and organization_id = p_org_id and is_active = true;

  if already_active then
    update public.user_device_sessions
    set last_seen_at = now(),
        device_kind = kind_clean,
        device_label = coalesce(nullif(left(btrim(p_device_label), 160), ''), device_label)
    where user_id = actor_id and organization_id = p_org_id and device_id = dev_clean;

    return jsonb_build_object(
      'allowed', true,
      'reason', 'existing_device',
      'device_kind', kind_clean,
      'max_devices', effective_max,
      'max_per_kind', per_kind_limit,
      'active_devices', active_cnt,
      'active_kind_devices', active_kind_cnt,
      'active_mobile', active_mobile,
      'active_desktop', active_desktop,
      'primary_position', m_row.primary_position,
      'extra_positions', m_row.extra_positions,
      'verification_status', m_row.verification_status,
      'verification_note', m_row.verification_note
    );
  end if;

  if active_cnt >= effective_max or active_kind_cnt >= per_kind_limit then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'device_limit_reached',
      'device_kind', kind_clean,
      'max_devices', effective_max,
      'max_per_kind', per_kind_limit,
      'active_devices', active_cnt,
      'active_kind_devices', active_kind_cnt,
      'active_mobile', active_mobile,
      'active_desktop', active_desktop,
      'verification_status', m_row.verification_status
    );
  end if;

  insert into public.user_device_sessions (
    user_id, organization_id, device_id, device_kind, device_label, is_active, first_seen_at, last_seen_at
  )
  values (
    actor_id, p_org_id, dev_clean, kind_clean, left(btrim(coalesce(p_device_label, '')), 160), true, now(), now()
  )
  on conflict (user_id, organization_id, device_id) do update
    set is_active = true,
        device_kind = excluded.device_kind,
        last_seen_at = now(),
        device_label = left(btrim(coalesce(p_device_label, '')), 160);

  return jsonb_build_object(
    'allowed', true,
    'reason', 'registered',
    'device_kind', kind_clean,
    'max_devices', effective_max,
    'max_per_kind', per_kind_limit,
    'active_devices', active_cnt + 1,
    'active_kind_devices', active_kind_cnt + 1,
    'active_mobile', active_mobile + case when kind_clean = 'mobile' then 1 else 0 end,
    'active_desktop', active_desktop + case when kind_clean = 'desktop' then 1 else 0 end,
    'primary_position', m_row.primary_position,
    'extra_positions', m_row.extra_positions,
    'verification_status', m_row.verification_status,
    'verification_note', m_row.verification_note
  );
end;
$$;

-- 10. User Payment History & Bell Notifications RPCs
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
    'subscription_expires_at', sm.subscription_expires_at
  ) order by ps.created_at desc), '[]'::jsonb)
  into out_rows
  from (
    select *
    from public.payment_submissions p
    where p.submitted_by = actor_id
      and (p_org_id is null or p.organization_id = p_org_id)
    order by p.created_at desc
    limit 20
  ) ps
  left join public.school_memberships sm
    on sm.user_id = ps.submitted_by and sm.organization_id = ps.organization_id;

  return out_rows;
end;
$$;

create or replace function public.get_my_notifications()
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
    'id', n.id,
    'organization_id', n.organization_id,
    'kind', n.kind,
    'title_tg', n.title_tg,
    'title_ru', n.title_ru,
    'body_tg', n.body_tg,
    'body_ru', n.body_ru,
    'meta', n.meta,
    'is_read', n.is_read,
    'created_at', n.created_at
  ) order by n.created_at desc), '[]'::jsonb)
  into out_rows
  from (
    select *
    from public.user_notifications u
    where u.user_id = actor_id
    order by u.created_at desc
    limit 40
  ) n;

  return out_rows;
end;
$$;

create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns integer
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  cnt integer := 0;
begin
  if actor_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  update public.user_notifications
  set is_read = true
  where user_id = actor_id
    and is_read = false
    and (p_ids is null or coalesce(array_length(p_ids, 1), 0) = 0 or id = any(p_ids));

  get diagnostics cnt = row_count;
  return cnt;
end;
$$;

-- 11. Admin Enriched Payment Analytics, Receipt Image Viewer & Blacklist Management RPCs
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
    'created_at', ps.created_at
  ) order by ps.created_at desc), '[]'::jsonb)
  into out_rows
  from public.payment_submissions ps
  left join public.organizations o on o.id = ps.organization_id
  left join public.user_profiles up on up.user_id = ps.submitted_by
  left join public.school_memberships sm on sm.user_id = ps.submitted_by and sm.organization_id = ps.organization_id
  where mgr_scope = '' or coalesce(o.region_name, '') = mgr_scope;

  return out_rows;
end;
$$;

create or replace function public.admin_get_payment_receipt_image(p_payment_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  org_reg text := null;
  img text := null;
begin
  select o.region_name, ps.receipt_image_data
  into org_reg, img
  from public.payment_submissions ps
  left join public.organizations o on o.id = ps.organization_id
  where ps.id = p_payment_id;

  if not smartmaktab_private.has_admin_permission('payments', org_reg) then
    raise exception 'super_admin required' using errcode = '42501';
  end if;

  return coalesce(img, '');
end;
$$;

create or replace function public.admin_list_blacklist()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  out_rows jsonb;
begin
  if not (smartmaktab_private.has_admin_permission('payments', null) or smartmaktab_private.has_admin_permission('roles', null)) then
    raise exception 'super_admin required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', up.user_id,
    'login_name', coalesce(up.login_name, ''),
    'full_name', coalesce(up.full_name, ''),
    'fraud_strike_count', up.fraud_strike_count,
    'is_blacklisted', up.is_blacklisted,
    'blacklisted_at', up.blacklisted_at,
    'blacklist_reason', up.blacklist_reason,
    'created_at', up.created_at,
    'organizations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'organization_id', o.id,
        'organization_name', o.name,
        'region_name', o.region_name,
        'primary_position', sm.primary_position,
        'account_active', sm.account_active
      ))
      from public.school_memberships sm
      join public.organizations o on o.id = sm.organization_id
      where sm.user_id = up.user_id
    ), '[]'::jsonb),
    'strikes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', fs.id,
        'reason', fs.reason,
        'transaction_id', fs.transaction_id,
        'sender_account', fs.sender_account,
        'matched_user_login', fs.matched_user_login,
        'details', fs.details,
        'created_at', fs.created_at
      ) order by fs.created_at desc)
      from public.payment_fraud_strikes fs
      where fs.user_id = up.user_id
    ), '[]'::jsonb)
  ) order by up.is_blacklisted desc, up.fraud_strike_count desc, up.updated_at desc), '[]'::jsonb)
  into out_rows
  from public.user_profiles up
  where up.is_blacklisted = true or up.fraud_strike_count > 0;

  return out_rows;
end;
$$;

create or replace function public.admin_set_blacklist_status(
  p_user_id uuid,
  p_blacklisted boolean,
  p_note text default ''
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
begin
  if not (smartmaktab_private.has_admin_permission('payments', null) or smartmaktab_private.has_admin_permission('roles', null)) then
    raise exception 'super_admin required' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'invalid user id' using errcode = '22023';
  end if;
  if not smartmaktab_private.is_developer() and (
    exists (select 1 from smartmaktab_private.platform_developers d where d.user_id = p_user_id)
    or exists (select 1 from public.admin_managers am where am.user_id = p_user_id)
  ) then
    raise exception 'cannot_modify_privileged_account' using errcode = '42501';
  end if;

  insert into public.user_profiles (user_id, full_name, preferred_lang)
  values (p_user_id, '', 'tg')
  on conflict (user_id) do nothing;

  if coalesce(p_blacklisted, false) then
    update public.user_profiles
    set is_blacklisted = true,
        fraud_strike_count = greatest(3, fraud_strike_count),
        blacklisted_at = coalesce(blacklisted_at, now()),
        blacklist_reason = coalesce(nullif(left(btrim(p_note), 240), ''), nullif(blacklist_reason, ''), 'Заблокирован администратором'),
        updated_at = now()
    where user_id = p_user_id;

    update public.school_memberships
    set account_active = false
    where user_id = p_user_id;
  else
    update public.user_profiles
    set is_blacklisted = false,
        fraud_strike_count = 0,
        blacklisted_at = null,
        blacklist_reason = left(btrim(coalesce(p_note, '')), 240),
        updated_at = now()
    where user_id = p_user_id;

    update public.school_memberships
    set account_active = true
    where user_id = p_user_id;

    insert into public.user_notifications (
      user_id, kind, title_tg, title_ru, body_tg, body_ru, meta
    ) values (
      p_user_id,
      'system',
      'Ҳисоби шумо аз рӯйхати сиёҳ бароварда шуд',
      'Ваш аккаунт разблокирован',
      'Маъмурияти SmartMaktab дастрасии ҳисоби шуморо барқарор кард.',
      'Администратор SmartMaktab разблокировал ваш аккаунт.',
      jsonb_build_object('unblocked_by', actor_id)
    );
  end if;

  return jsonb_build_object('ok', true, 'user_id', p_user_id, 'is_blacklisted', coalesce(p_blacklisted, false));
end;
$$;

revoke all on function
  public.submit_payment_receipt_v2(uuid, text, text, numeric, text, text, numeric, jsonb, text, text, text, timestamptz, boolean, text, text, text[], boolean, integer, integer, text),
  public.get_my_payment_submissions(uuid),
  public.get_my_notifications(),
  public.mark_notifications_read(uuid[]),
  public.admin_list_payment_submissions(),
  public.admin_get_payment_receipt_image(uuid),
  public.admin_list_blacklist(),
  public.admin_set_blacklist_status(uuid, boolean, text)
from public, anon;

grant execute on function
  public.submit_payment_receipt_v2(uuid, text, text, numeric, text, text, numeric, jsonb, text, text, text, timestamptz, boolean, text, text, text[], boolean, integer, integer, text),
  public.get_my_payment_submissions(uuid),
  public.get_my_notifications(),
  public.mark_notifications_read(uuid[]),
  public.admin_list_payment_submissions(),
  public.admin_get_payment_receipt_image(uuid),
  public.admin_list_blacklist(),
  public.admin_set_blacklist_status(uuid, boolean, text)
to authenticated;

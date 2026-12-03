-- Prepared, NOT applied. No deploy step includes this file.
--
-- Why this file exists
-- -------------------
-- `public.get_license_status()` today decides two periods with `<=`:
--
--   * an org-wide contract:      now_ts less-or-equal lic.expires_at   -> access_allowed = true
--   * a personal subscription:   now_ts less-or-equal mem.subscription_expires_at -> access_allowed = true
--
-- so at the exact instant a paid period ends the server still answers `access_allowed: true`,
-- and only afterwards does it move on (grace, or expired). The PC build blocks at
-- `now >= expiresAt`, and a personal subscription is meant to stop strictly at the confirmed
-- date, with no grace of its own. The server therefore disagrees with the client on one instant.
--
-- What this file changes
-- ----------------------
-- Exactly two comparisons, `less-or-equal` -> `strictly less`. The school-wide grace branch (grace_days) is untouched,
-- the personal branch still has no grace, and every returned field stays the same.
--
-- Why it is based on 20261207000100 and not on 20261125000200
-- -----------------------------------------------------------
-- The function was redefined four times (20261125000200, 20261126000200, 20261126000500,
-- 20261207000100). 20261207000100 is the latest, and it is the one that carries the personal
-- subscription rules. A migration written against an older definition would silently delete
-- those rules, so this file re-declares the latest body with only the two comparisons changed.
-- Whoever applies it must re-check that no newer migration has redefined the function since.
--
-- Decided by the owner before applying: whether a school-wide contract should also fall into
-- `grace` right after its end (it does today, and this file keeps that), or whether grace must
-- be removed as well. That is a separate change and is not made here.
--
-- Rollback: re-apply the definition from 20261207000100_subject_categories_underpayment_and_subscription_stacking.sql.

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
      elsif now_ts < mem.subscription_expires_at and mem.subscription_status in ('trial', 'active') then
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
  elsif now_ts < lic.expires_at and lic.status in ('trial', 'active') then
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

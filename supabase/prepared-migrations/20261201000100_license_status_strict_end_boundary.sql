-- Prepared, NOT applied. It lives OUTSIDE supabase/migrations/, because every file in that
-- directory is applied automatically by the test boot and by a normal deploy. It must be moved
-- into supabase/migrations/ only when the owner approves it, and reviewed by hand.
--
-- Why it is not needed for the personal subscription (already correct today)
-- ----------------------------------------------------------------------
-- The live definition of public.get_license_status() is the one in
-- 20261208000100_personal_subscription_admin_controls.sql (the function was redefined six times;
-- this is the last one). It already ends the personal period strictly:
--     now() < m.subscription_expires_at
-- and it returns `grace_days: 0`, so a personal subscription has no grace of its own. Nothing in
-- this area has to change.
--
-- What is still open: the school-wide contract
-- --------------------------------------------
-- That same live definition no longer reads public.school_licenses at all, so an org-wide
-- contract is answered by whichever definition ran before it — and every one of those compares
-- `now_ts <= lic.expires_at`, i.e. at the exact end instant the school is still allowed in, and
-- only afterwards does it fall into the 30-day grace window. The PC client blocks at
-- `now >= expiresAt`. The two therefore disagree on exactly one instant, for school contracts.
--
-- This file adds that missing branch to the live function and ends it strictly:
--     now() < lic.expires_at   -> active, then grace_days, then expired
-- The personal branch above it is copied verbatim and keeps answering first, so nothing about a
-- personal subscription changes. Every existing field is preserved.
--
-- Owner decisions still required before applying
-- ---------------------------------------------
--  1. Whether a school contract should fall into `grace` right after its end (it does today and
--     this file keeps that), or whether grace must go away as well. Removing grace is a separate,
--     larger change and is NOT made here.
--  2. Whether the missing school branch is intended at all: today a cabinet reads the previous
--     definition for school contracts, which is fragile and should be settled explicitly.
--
-- Rollback: re-apply get_license_status() from 20261208000100_personal_subscription_admin_controls.sql.

create or replace function public.get_license_status(p_org_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' set row_security = off as $$
declare
  m public.school_memberships%rowtype;
  lic public.school_licenses%rowtype;
  grace_end timestamptz;
  v_status text;
  v_allowed boolean;
begin
  if auth.uid() is null or p_org_id is null then
    raise exception 'license read denied' using errcode = '42501';
  end if;
  if smartmaktab_private.is_developer() then
    return jsonb_build_object('configured', false, 'organization_id', p_org_id,
      'status', 'none', 'effective_status', 'active', 'server_now', now());
  end if;
  select * into m from public.school_memberships where user_id = auth.uid() and organization_id = p_org_id;
  if not found then raise exception 'license read denied' using errcode = '42501'; end if;

  -- A school-wide contract (or a school user with no personal schedule) is decided exactly as
  -- before, except that its paid period also ends at expires_at, not one instant later.
  select * into lic from public.school_licenses where organization_id = p_org_id;
  if lic.organization_id is not null and coalesce(lic.notes, '') not in ('auto_verified_ocr', 'payment_verified') then
    grace_end := lic.expires_at + make_interval(days => lic.grace_days);
    if lic.status = 'suspended' then
      return jsonb_build_object('configured', true, 'organization_id', p_org_id, 'status', lic.status,
        'effective_status', 'suspended', 'plan_code', lic.plan_code, 'starts_at', lic.starts_at,
        'expires_at', lic.expires_at, 'grace_days', lic.grace_days, 'grace_until', grace_end,
        'offline_token_version', lic.offline_token_version, 'access_allowed', false,
        'days_left', 0, 'grace_days_left', 0, 'server_now', now());
    elsif now() < lic.expires_at and lic.status in ('trial', 'active') then
      return jsonb_build_object('configured', true, 'organization_id', p_org_id, 'status', lic.status,
        'effective_status', lic.status, 'plan_code', lic.plan_code, 'starts_at', lic.starts_at,
        'expires_at', lic.expires_at, 'grace_days', lic.grace_days, 'grace_until', grace_end,
        'offline_token_version', lic.offline_token_version, 'access_allowed', true,
        'days_left', greatest(0, ceil(extract(epoch from (lic.expires_at - now())) / 86400.0)::integer),
        'grace_days_left', lic.grace_days, 'server_now', now());
    elsif lic.grace_days > 0 and now() <= grace_end and lic.status <> 'expired' then
      return jsonb_build_object('configured', true, 'organization_id', p_org_id, 'status', lic.status,
        'effective_status', 'grace', 'plan_code', lic.plan_code, 'starts_at', lic.starts_at,
        'expires_at', lic.expires_at, 'grace_days', lic.grace_days, 'grace_until', grace_end,
        'offline_token_version', lic.offline_token_version, 'access_allowed', true,
        'days_left', 0,
        'grace_days_left', greatest(0, ceil(extract(epoch from (grace_end - now())) / 86400.0)::integer),
        'server_now', now());
    else
      return jsonb_build_object('configured', true, 'organization_id', p_org_id, 'status', lic.status,
        'effective_status', 'expired', 'plan_code', lic.plan_code, 'starts_at', lic.starts_at,
        'expires_at', lic.expires_at, 'grace_days', lic.grace_days, 'grace_until', grace_end,
        'offline_token_version', lic.offline_token_version, 'access_allowed', false,
        'days_left', 0, 'grace_days_left', 0, 'server_now', now());
    end if;
  end if;

  v_allowed := coalesce(m.account_active, false) and not m.subscription_test_locked
    and m.subscription_status in ('trial', 'active')
    and m.subscription_expires_at is not null and now() < m.subscription_expires_at;
  v_status := case when m.subscription_test_locked then 'test_locked'
    when m.subscription_status = 'suspended' then 'suspended'
    when v_allowed then m.subscription_status else 'expired' end;
  return jsonb_build_object('configured', true, 'strict_personal', true,
    'organization_id', p_org_id, 'status', m.subscription_status, 'effective_status', v_status,
    'test_locked', m.subscription_test_locked, 'plan_code', 'personal_' || coalesce(m.subscription_months,1)::text || 'm',
    'starts_at', m.created_at, 'expires_at', m.subscription_expires_at, 'grace_days', 0,
    'grace_until', m.subscription_expires_at, 'offline_token_version', 1,
    'access_allowed', v_allowed, 'days_left', greatest(0, ceil(extract(epoch from (m.subscription_expires_at - now())) / 86400.0)::integer),
    'grace_days_left', 0, 'subscription_months', m.subscription_months,
    'verification_status', m.verification_status, 'server_now', now());
end;
$$;

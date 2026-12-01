-- Subscription testing is separate from account suspension and never changes paid time.
alter table public.school_memberships
  add column if not exists subscription_test_locked boolean not null default false;

create table if not exists smartmaktab_private.subscription_admin_audit (
  id bigint generated always as identity primary key,
  membership_id uuid not null,
  actor_id uuid not null,
  action text not null,
  previous_expires_at timestamptz,
  new_expires_at timestamptz,
  previous_test_locked boolean not null,
  new_test_locked boolean not null,
  created_at timestamptz not null default now()
);
revoke all on smartmaktab_private.subscription_admin_audit from public, anon, authenticated;

create or replace function public.admin_control_personal_subscription(
  p_membership_id uuid,
  p_action text,
  p_expires_at timestamptz default null,
  p_test_locked boolean default null
) returns jsonb
language plpgsql security definer set search_path = '' set row_security = off as $$
declare
  m public.school_memberships%rowtype;
  org_region text;
  next_exp timestamptz;
  next_test boolean;
begin
  select * into m from public.school_memberships where id = p_membership_id for update;
  if not found then raise exception 'membership not found' using errcode = '22023'; end if;
  select region_name into org_region from public.organizations where id = m.organization_id;
  if not smartmaktab_private.has_admin_permission('roles', org_region) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if not smartmaktab_private.is_developer() and (
    exists (select 1 from smartmaktab_private.platform_developers d where d.user_id = m.user_id)
    or exists (select 1 from public.admin_managers a where a.user_id = m.user_id)
  ) then raise exception 'cannot_modify_privileged_account' using errcode = '42501'; end if;
  next_exp := m.subscription_expires_at;
  next_test := m.subscription_test_locked;
  if p_action = 'test' and p_test_locked is not null and p_expires_at is null then
    next_test := p_test_locked;
  elsif p_action = 'set_expiry' and p_expires_at is not null and p_test_locked is null then
    if m.subscription_status = 'suspended' then
      raise exception 'cannot change expiry for suspended subscription' using errcode = '22023';
    end if;
    next_exp := p_expires_at;
  elsif p_action = 'expire_now' and p_expires_at is null and p_test_locked is null then
    next_exp := least(coalesce(m.subscription_expires_at, now()), now());
  else
    raise exception 'invalid subscription action' using errcode = '22023';
  end if;
  update public.school_memberships
    set subscription_expires_at = next_exp, subscription_test_locked = next_test,
        subscription_status = case when p_action = 'set_expiry' and m.subscription_status = 'expired' and next_exp > now() then 'active' else m.subscription_status end
    where id = m.id;
  insert into smartmaktab_private.subscription_admin_audit
    (membership_id, actor_id, action, previous_expires_at, new_expires_at, previous_test_locked, new_test_locked)
    values (m.id, auth.uid(), p_action, m.subscription_expires_at, next_exp, m.subscription_test_locked, next_test);
  return jsonb_build_object('membership_id', m.id, 'subscription_expires_at', next_exp, 'subscription_test_locked', next_test);
end;
$$;
revoke all on function public.admin_control_personal_subscription(uuid,text,timestamptz,boolean) from public, anon;
grant execute on function public.admin_control_personal_subscription(uuid,text,timestamptz,boolean) to authenticated;

-- Personal entitlement is authoritative, even if the organisation has a licence.
create or replace function public.get_license_status(p_org_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' set row_security = off as $$
declare
  m public.school_memberships%rowtype;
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

-- A fully verified receipt ends the simulation too. Underpaid/pending receipts do not.
create or replace function smartmaktab_private.unlock_subscription_test_on_verified_payment()
returns trigger language plpgsql security definer set search_path = '' set row_security = off as $$
begin
  if new.status = 'verified' and new.submitted_by is not null and new.organization_id is not null
     and (tg_op = 'INSERT' or old.status is distinct from 'verified') then
    update public.school_memberships set subscription_test_locked = false
    where user_id = new.submitted_by and organization_id = new.organization_id and subscription_test_locked;
  end if;
  return new;
end;
$$;
drop trigger if exists subscription_test_payment_verified on public.payment_submissions;
create trigger subscription_test_payment_verified after insert or update of status on public.payment_submissions
  for each row execute function smartmaktab_private.unlock_subscription_test_on_verified_payment();

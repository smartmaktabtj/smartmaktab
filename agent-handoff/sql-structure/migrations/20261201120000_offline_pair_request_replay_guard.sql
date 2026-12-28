-- A request id is an idempotency key: retrying after a lost HTTP response for
-- the same signed request returns the original signed grant, never a new one.
create table if not exists smartmaktab_private.offline_pair_request_uses (
  request_id uuid primary key,
  device_id text not null check (device_id ~ '^[a-f0-9]{64}$'),
  user_id uuid not null,
  organization_id uuid not null,
  expires_at timestamptz not null,
  grant_envelope jsonb not null check (jsonb_typeof(grant_envelope) = 'object'),
  consumed_at timestamptz not null default now(),
  check (expires_at > consumed_at)
);
revoke all on smartmaktab_private.offline_pair_request_uses from public, anon, authenticated, service_role;
alter table smartmaktab_private.offline_pair_request_uses enable row level security;

create or replace function public.consume_offline_pair_request(
  p_request_id uuid,
  p_device_id text,
  p_user_id uuid,
  p_organization_id uuid,
  p_expires_at timestamptz,
  p_grant_envelope jsonb
) returns jsonb
language plpgsql security definer set search_path = '' set row_security = off as $$
declare
  inserted_count integer;
  prior smartmaktab_private.offline_pair_request_uses%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_request_id is null or p_device_id !~ '^[a-f0-9]{64}$' or p_user_id is null or p_organization_id is null
     or p_expires_at is null or p_expires_at <= now() or p_expires_at > now() + interval '15 minutes'
     or p_grant_envelope is null or jsonb_typeof(p_grant_envelope) <> 'object' then
    raise exception 'invalid offline pairing request claim' using errcode = '22023';
  end if;

  -- Expired request ids are no longer valid capabilities; pruning bounds storage.
  delete from smartmaktab_private.offline_pair_request_uses where expires_at <= now();
  insert into smartmaktab_private.offline_pair_request_uses
    (request_id, device_id, user_id, organization_id, expires_at, grant_envelope)
  values (p_request_id, p_device_id, p_user_id, p_organization_id, p_expires_at, p_grant_envelope)
  on conflict (request_id) do nothing;
  get diagnostics inserted_count = row_count;
  if inserted_count = 1 then
    return jsonb_build_object('consumed', true, 'grant', p_grant_envelope);
  end if;

  -- INSERT .. ON CONFLICT serializes concurrent retries. Only the exact same
  -- authenticated account/school/device may recover the first signed result.
  select * into prior from smartmaktab_private.offline_pair_request_uses
   where request_id = p_request_id;
  if found and prior.device_id = p_device_id and prior.user_id = p_user_id
     and prior.organization_id = p_organization_id and prior.expires_at = p_expires_at
     and prior.expires_at > now() then
    return jsonb_build_object('consumed', false, 'grant', prior.grant_envelope);
  end if;
  return jsonb_build_object('consumed', false, 'grant', null);
end;
$$;
revoke all on function public.consume_offline_pair_request(uuid,text,uuid,uuid,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.consume_offline_pair_request(uuid,text,uuid,uuid,timestamptz,jsonb) to service_role;

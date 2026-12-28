-- ============================================================================
-- Stage 4+: Student Update Requests — In-place Pending Edit & Sender Cancel
-- Allows requesters (and approvers) to update or cancel a 'pending' request
-- before leadership approval.
-- ============================================================================

do $$
declare
  c_name text;
begin
  for c_name in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.student_update_requests'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%status%'
  loop
    execute format('alter table public.student_update_requests drop constraint if exists %I', c_name);
  end loop;
end;
$$;

alter table public.student_update_requests
  add constraint student_update_requests_status_check
  check (status in ('pending','approved','rejected','cancelled'));

create or replace function public.update_pending_student_request(
  p_request_id uuid,
  p_class_code text default '',
  p_action_type text default 'import',
  p_replace_class boolean default false,
  p_rows_payload jsonb default '[]'::jsonb,
  p_summary_text text default ''
) returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  req_row public.student_update_requests%rowtype;
  act_clean text := case when lower(btrim(coalesce(p_action_type, ''))) in ('import','add','update','delete') then lower(btrim(p_action_type)) else 'import' end;
  cls_clean text := upper(left(btrim(coalesce(p_class_code, '')), 24));
begin
  if actor_id is null or p_request_id is null then
    raise exception 'student request update denied' using errcode = '42501';
  end if;

  select * into req_row from public.student_update_requests where id = p_request_id for update;
  if not found then
    raise exception 'student update request not found' using errcode = '55000';
  end if;
  if req_row.status <> 'pending' then
    raise exception 'only pending request can be edited' using errcode = '55000';
  end if;

  if not (
    (req_row.requested_by = actor_id and smartmaktab_private.can_write_school(req_row.organization_id))
    or smartmaktab_private.can_approve_student_updates(req_row.organization_id)
  ) then
    raise exception 'student request update denied' using errcode = '42501';
  end if;

  if p_rows_payload is null or jsonb_typeof(p_rows_payload) <> 'array' or jsonb_array_length(p_rows_payload) = 0 then
    raise exception 'rows payload required' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows_payload) > 1500 then
    raise exception 'too many rows in request' using errcode = '22023';
  end if;

  update public.student_update_requests
  set class_code = cls_clean,
      action_type = act_clean,
      replace_class = coalesce(p_replace_class, false),
      rows_payload = p_rows_payload,
      summary_text = left(btrim(coalesce(p_summary_text, '')), 400),
      created_at = now()
  where id = req_row.id;

  return req_row.id;
end;
$$;

create or replace function public.cancel_student_update_request(
  p_request_id uuid,
  p_note text default ''
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  actor_id uuid := auth.uid();
  req_row public.student_update_requests%rowtype;
  rev_name text := '';
begin
  if actor_id is null or p_request_id is null then
    raise exception 'student request cancel denied' using errcode = '42501';
  end if;

  select * into req_row from public.student_update_requests where id = p_request_id for update;
  if not found then
    raise exception 'student update request not found' using errcode = '55000';
  end if;
  if req_row.status <> 'pending' then
    raise exception 'request already finalized' using errcode = '55000';
  end if;

  if not (
    (req_row.requested_by = actor_id and smartmaktab_private.can_write_school(req_row.organization_id))
    or smartmaktab_private.can_approve_student_updates(req_row.organization_id)
  ) then
    raise exception 'student request cancel denied' using errcode = '42501';
  end if;

  select coalesce(up.full_name, up.login_name, '') into rev_name
  from public.user_profiles up
  where up.user_id = actor_id;

  update public.student_update_requests
  set status = 'cancelled',
      reviewed_by = actor_id,
      reviewed_by_name = left(coalesce(rev_name, ''), 160),
      review_note = left(coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Бекор карда шуд'), 400),
      reviewed_at = now()
  where id = req_row.id;

  return jsonb_build_object(
    'request_id', req_row.id,
    'status', 'cancelled'
  );
end;
$$;

revoke all on function
  public.update_pending_student_request(uuid, text, text, boolean, jsonb, text),
  public.cancel_student_update_request(uuid, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.update_pending_student_request(uuid, text, text, boolean, jsonb, text),
  public.cancel_student_update_request(uuid, text)
to authenticated;

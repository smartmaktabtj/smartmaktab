-- Snapshots of a school record are readable by every member of the school, and the client
-- writes their payload. The author of a snapshot therefore cannot be taken from the
-- payload (any client could claim `saved_by`): it is taken from the server-side column
-- `public.school_records.updated_by`, which is set from `auth.uid()` inside
-- `public.save_school_record` and cannot be supplied by the client.
--
-- `public.get_school_records_detail` keeps its shape for existing callers. A second
-- function returns the payload with one extra field, `snapshot_saved_by`, and only fills it
-- for the account that actually saved that snapshot. Every other reader of the same record
-- gets `null`, so a device can no longer mistake a colleague's snapshot for its own.
--
-- Nothing is deleted or rewritten: this migration only adds a function. It has to be
-- applied deliberately and separately from a release (see docs/offline-upgrade-impact.md).

create or replace function public.get_school_records_detail_owned(
  p_org_id uuid,
  p_record_type text default null,
  p_include_deleted boolean default false
)
returns table(id uuid, record_type text, title text, payload jsonb, deleted_at timestamptz, created_at timestamptz, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' set row_security = off as $$
begin
  if auth.uid() is null or p_org_id is null
     or (not smartmaktab_private.is_developer() and not smartmaktab_private.can_read_org(p_org_id)) then
    raise exception 'access denied' using errcode = '42501';
  end if;
  return query
  select
    r.id,
    r.record_type,
    r.title,
    case
      -- Only the author of the snapshot learns that it is the author's own.
      when r.updated_by is not null and r.updated_by = auth.uid()
        then r.payload || jsonb_build_object('snapshot_saved_by', r.updated_by)
      else r.payload || jsonb_build_object('snapshot_saved_by', null)
    end as payload,
    r.deleted_at,
    r.created_at,
    r.updated_at
  from public.school_records r
  where r.organization_id = p_org_id
    and (p_record_type is null or r.record_type = p_record_type)
    and (r.deleted_at is null or (p_include_deleted and (smartmaktab_private.is_developer() or smartmaktab_private.can_write_school(p_org_id))))
  order by r.updated_at desc, r.id
  limit 200;
end;
$$;

revoke all on function public.get_school_records_detail_owned(uuid, text, boolean) from public, anon, service_role;
grant execute on function public.get_school_records_detail_owned(uuid, text, boolean) to authenticated;

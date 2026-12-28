-- Resolve only the conflict the device actually displayed. The row lock spans
-- validation and the existing resolve function, preventing a different conflict
-- from being cleared by a stale request. Existing RPC remains for old clients.
create or replace function public.sync_local_document_resolve_checked(
  p_document_id uuid, p_choice text, p_revision integer,
  p_server_html text, p_server_hash text, p_title text,
  p_device_html text, p_device_hash text
) returns jsonb
language plpgsql security definer set search_path = '' set row_security = off as $$
declare
  actor_id uuid := auth.uid();
  current_row public.user_local_documents%rowtype;
begin
  if actor_id is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_choice not in ('server', 'device') then raise exception 'invalid choice' using errcode = '22023'; end if;
  select * into current_row from public.user_local_documents
    where id = p_document_id and user_id = actor_id for update;
  if not found then raise exception 'document not found' using errcode = '42501'; end if;
  if not smartmaktab_private.can_sync_local_documents(current_row.organization_id, current_row.cabinet_id) then
    raise exception 'sync scope denied' using errcode = '42501';
  end if;
  if current_row.deleted_at is not null then raise exception 'document_deleted' using errcode = 'P0001'; end if;
  if current_row.conflict_hash is null then
    return jsonb_build_object('ok', true, 'status', 'no_conflict', 'revision', current_row.revision);
  end if;
  if current_row.revision is distinct from p_revision or current_row.title is distinct from p_title
     or current_row.html is distinct from p_server_html or current_row.content_hash is distinct from p_server_hash
     or current_row.conflict_html is distinct from p_device_html or current_row.conflict_hash is distinct from p_device_hash then
    raise exception 'conflict_version_changed' using errcode = 'P0001';
  end if;
  return public.sync_local_document_resolve(p_document_id, p_choice, null);
end;
$$;
revoke all on function public.sync_local_document_resolve_checked(uuid,text,integer,text,text,text,text,text) from public, anon;
grant execute on function public.sync_local_document_resolve_checked(uuid,text,integer,text,text,text,text,text) to authenticated;

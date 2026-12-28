-- Do not remove a newer document or an unresolved conflict. Lock and check the
-- server row in the same transaction as the soft delete; retries are harmless.
create or replace function public.sync_local_document_delete_checked(p_document_id uuid, p_revision integer)
returns jsonb language plpgsql security definer set search_path = '' set row_security = off as $$
declare
  actor_id uuid := auth.uid();
  current_row public.user_local_documents%rowtype;
begin
  if actor_id is null then raise exception 'authentication required' using errcode = '42501'; end if;
  select * into current_row from public.user_local_documents where id=p_document_id and user_id=actor_id for update;
  if not found then raise exception 'document not found' using errcode = '42501'; end if;
  if not smartmaktab_private.can_sync_local_documents(current_row.organization_id,current_row.cabinet_id) then
    raise exception 'sync scope denied' using errcode = '42501';
  end if;
  if p_revision is null or p_revision < 1 or current_row.revision <> p_revision then
    return jsonb_build_object('ok', false, 'status', 'conflict', 'revision', current_row.revision);
  end if;
  if current_row.deleted_at is not null then
    return jsonb_build_object('ok', true, 'status', 'deleted', 'revision', current_row.revision);
  end if;
  if current_row.conflict_hash is not null then
    return jsonb_build_object('ok', false, 'status', 'conflict', 'revision', current_row.revision);
  end if;
  return public.sync_local_document_delete(p_document_id, p_revision);
end;
$$;
revoke all on function public.sync_local_document_delete_checked(uuid,integer) from public, anon;
grant execute on function public.sync_local_document_delete_checked(uuid,integer) to authenticated;

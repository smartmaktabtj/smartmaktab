-- The document sync RPCs must enforce the same personal subscription and
-- explicitly held positions as the rest of the cabinet, including on resolve
-- and delete. Never trust position_profiles as an authorization source.
create or replace function smartmaktab_private.can_sync_local_documents(
  p_org_id uuid, p_cabinet_id text
) returns boolean
language sql stable security definer set search_path = '' set row_security = off as $$
  select auth.uid() is not null and p_org_id is not null and p_cabinet_id is not null
    and not exists (select 1 from public.user_profiles p
                    where p.user_id = auth.uid() and coalesce(p.is_blacklisted, false))
    and exists (
      select 1 from public.school_memberships m
      where m.user_id = auth.uid() and m.organization_id = p_org_id
        and m.account_active = true and m.subscription_status in ('trial', 'active')
        and m.subscription_expires_at > now() and not m.subscription_test_locked
        and (m.primary_position = p_cabinet_id or p_cabinet_id = any(coalesce(m.extra_positions, '{}'::text[])))
    );
$$;
revoke all on function smartmaktab_private.can_sync_local_documents(uuid, text) from public, anon, authenticated, service_role;

-- Push/list already call the predicate. Resolve/delete identify their scope from
-- the locked row, not caller-supplied arguments. Fail rather than silently skip
-- if an unexpected prior definition is present.
do $$
declare
  fn regprocedure;
  definition text;
  original text := E'  if not found then\n    raise exception ''document not found'' using errcode = ''42501'';\n  end if;';
  guarded text := E'  if not found then\n    raise exception ''document not found'' using errcode = ''42501'';\n  end if;\n  if not smartmaktab_private.can_sync_local_documents(row_current.organization_id, row_current.cabinet_id) then\n    raise exception ''sync scope denied'' using errcode = ''42501'';\n  end if;';
begin
  foreach fn in array array[
    'public.sync_local_document_resolve(uuid,text,text)'::regprocedure,
    'public.sync_local_document_delete(uuid,integer)'::regprocedure
  ] loop
    definition := replace(pg_get_functiondef(fn), chr(13), ''); -- SQL Editor may preserve CRLF in function bodies.
    if position(original in definition) = 0 or position('can_sync_local_documents' in definition) > 0 then
      raise exception 'unexpected document sync function definition: %', fn;
    end if;
    execute replace(definition, original, guarded);
  end loop;
end;
$$;

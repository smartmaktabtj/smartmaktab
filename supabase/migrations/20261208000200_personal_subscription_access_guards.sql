-- Add the entitlement check to existing authorizers while preserving live fixes.
do $$
declare r record; def text; patched text; seen integer := 0;
begin
  for r in select p.oid,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='smartmaktab_private' and p.proname=any(array['can_read_org','can_write_school','summary_allowed','can_review_school_as_authority','is_school_director','is_school_account_verifier','can_manage_membership','can_approve_student_updates'])
  loop
    seen := seen + 1;
    def := replace(pg_get_functiondef(r.oid), chr(13), ''); -- SQL Editor may preserve CRLF.
    if position('subscription_test_locked' in def) > 0 then continue; end if;
    if position('and m.account_active = true' in def) = 0 then raise exception 'authorizer format changed: %',r.proname; end if;
    patched := replace(def, 'and m.account_active = true', 'and m.account_active = true and m.subscription_status in (''trial'',''active'') and m.subscription_expires_at > now() and not m.subscription_test_locked');
    execute patched;
  end loop;
  if seen <> 8 then raise exception 'expected 8 subscription authorizers, found %',seen; end if;
end $$;

-- User-owned documents are shared across a user's organisations. They require at
-- least one active personal subscription; org-scoped calls additionally require
-- the subscription for the specific organisation.
create or replace function smartmaktab_private.has_personal_subscription(p_org_id uuid default null)
returns boolean language sql stable security definer set search_path = '' set row_security = off as $$
  select auth.uid() is not null and (
    smartmaktab_private.is_developer()
    or smartmaktab_private.is_active_admin_manager()
    or exists (
      select 1 from public.school_memberships m
      where m.user_id = auth.uid() and (p_org_id is null or m.organization_id = p_org_id)
        and m.account_active = true and m.subscription_status in ('trial','active')
        and m.subscription_expires_at > now() and not m.subscription_test_locked
    )
  );
$$;
revoke all on function smartmaktab_private.has_personal_subscription(uuid) from public, anon;
grant execute on function smartmaktab_private.has_personal_subscription(uuid) to authenticated;

-- These restrictive policies cannot be bypassed by another permissive policy.
create policy subscription_doc_categories on public.document_categories as restrictive for select to authenticated
  using (smartmaktab_private.has_personal_subscription(null));
create policy subscription_doc_subcategories on public.document_subcategories as restrictive for select to authenticated
  using (smartmaktab_private.has_personal_subscription(null));
create policy subscription_doc_templates on public.document_templates as restrictive for select to authenticated
  using (smartmaktab_private.has_personal_subscription(null));
create policy subscription_doc_folders on public.user_document_folders as restrictive for select to authenticated
  using (smartmaktab_private.has_personal_subscription(null));
create policy subscription_doc_items on public.user_document_items as restrictive for select to authenticated
  using (smartmaktab_private.has_personal_subscription(null));
create policy subscription_doc_audit on public.document_print_audit as restrictive for select to authenticated
  using (smartmaktab_private.has_personal_subscription(null));

-- Guard document/profile RPCs without overwriting other production fixes.
do $$
declare r record; def text; guarded text; arg text; seen integer := 0;
begin
  for r in select p.oid,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname=any(array['create_user_document_folder','rename_user_document_folder','delete_user_document_folder','toggle_user_document_favorite','copy_template_to_user_folder','remove_user_document_item','save_user_document_draft','reset_user_document_draft','log_document_print','get_position_document_library','get_aliya_school_context','territory_summary','upsert_my_position_profiles','upsert_my_profile'])
  loop
    seen := seen + 1;
    def := replace(pg_get_functiondef(r.oid), chr(13), ''); -- SQL Editor may preserve CRLF.
    if position('personal subscription required' in def) > 0 then continue; end if;
    if position(E'\nbegin\n' in def)=0 then raise exception 'RPC format changed: %',r.proname; end if;
    arg := case when r.proname in ('get_position_document_library','get_aliya_school_context','upsert_my_position_profiles') then 'p_org_id' when r.proname='territory_summary' then 'p_authority' else 'null' end;
    guarded := regexp_replace(def, E'\nbegin\n', E'\nbegin\n  if not smartmaktab_private.has_personal_subscription(' || arg || E') then\n    raise exception ''personal subscription required'' using errcode = ''42501'';\n  end if;\n');
    execute guarded;
  end loop;
  if seen <> 14 then raise exception 'expected 14 subscription RPCs, found %',seen; end if;
end $$;

-- Storage is a separate RLS surface. Do not let a cached object URL bypass the
-- subscription check; other buckets (including payment/receipt flows) are untouched.
do $$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists subscription_document_storage on storage.objects';
    execute $policy$
      create policy subscription_document_storage on storage.objects
      as restrictive for all to authenticated
      using (bucket_id not in ('doc-templates-private','doc-drafts-private')
        or smartmaktab_private.has_personal_subscription(null))
      with check (bucket_id not in ('doc-templates-private','doc-drafts-private')
        or smartmaktab_private.has_personal_subscription(null))
    $policy$;
  end if;
end;
$$;

-- SmartMaktab — schema snapshot, part 6: Row Level Security.
-- Источник: pg_policies и pg_class.relrowsecurity живой базы waorfkkavzzpbrsvjjln, снято только чтением 2026-12-13.
--
-- Включённый RLS: 38 таблиц из 39. Единственное исключение — smartmaktab_private.subscription_admin_audit
-- (доступ к ней закрыт грантами: revoke all from public, anon, authenticated в миграции
-- 20261208000100_personal_subscription_admin_controls.sql).
-- Всего 37 политик. Политики только на чтение (кроме user_notifications.own_update): запись идёт
-- через SECURITY DEFINER RPC из 07_functions.sql.

alter table public.account_verification_requests enable row level security;
alter table public.accountant_payroll_configs enable row level security;
alter table public.admin_managers enable row level security;
alter table public.audit_events enable row level security;
alter table public.content_pack_revisions enable row level security;
alter table public.document_categories enable row level security;
alter table public.document_print_audit enable row level security;
alter table public.document_subcategories enable row level security;
alter table public.document_templates enable row level security;
alter table public.library_books enable row level security;
alter table public.library_loans enable row level security;
alter table public.organizations enable row level security;
alter table public.payment_fraud_strikes enable row level security;
alter table public.payment_submissions enable row level security;
alter table public.quarter_grades enable row level security;
alter table public.role_tariffs enable row level security;
alter table public.school_licenses enable row level security;
alter table public.school_memberships enable row level security;
alter table public.school_records enable row level security;
alter table public.school_students enable row level security;
alter table public.school_summary_revisions enable row level security;
alter table public.student_update_requests enable row level security;
alter table public.subscription_plans enable row level security;
alter table public.tajikistan_locations enable row level security;
alter table public.teacher_workloads enable row level security;
alter table public.user_device_sessions enable row level security;
alter table public.user_document_folders enable row level security;
alter table public.user_document_items enable row level security;
alter table public.user_local_document_revisions enable row level security;
alter table public.user_local_documents enable row level security;
alter table public.user_notifications enable row level security;
alter table public.user_profiles enable row level security;
alter table public.verification_submissions enable row level security;
alter table smartmaktab_private.local_document_sync_config enable row level security;
alter table smartmaktab_private.offline_pair_request_uses enable row level security;
alter table smartmaktab_private.platform_developers enable row level security;
-- alter table smartmaktab_private.subscription_admin_audit enable row level security; -- RLS выключен в живой базе
alter table smartmaktab_private.summary_requests enable row level security;
alter table smartmaktab_private.summary_scope enable row level security;

-- Политики.
create policy accountant_payroll_configs_read on public.accountant_payroll_configs as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or smartmaktab_private.can_read_org(organization_id));
create policy admin_managers_read on public.admin_managers as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or (user_id = (select auth.uid())));
create policy audit_read on public.audit_events as permissive for select to authenticated using ((select smartmaktab_private.is_developer()));
create policy content_pack_revisions_read on public.content_pack_revisions as permissive for select to authenticated using ((select smartmaktab_private.is_developer()));
create policy doc_cat_read_auth on public.document_categories as permissive for select to authenticated using (smartmaktab_private.is_developer() or smartmaktab_private.has_admin_permission('documents'::text) or (is_active = true));
create policy subscription_doc_categories on public.document_categories as restrictive for select to authenticated using smartmaktab_private.has_personal_subscription(null::uuid);
create policy doc_print_audit_own on public.document_print_audit as permissive for select to authenticated using ((user_id = auth.uid()) or smartmaktab_private.is_developer());
create policy subscription_doc_audit on public.document_print_audit as restrictive for select to authenticated using smartmaktab_private.has_personal_subscription(null::uuid);
create policy doc_sub_read_auth on public.document_subcategories as permissive for select to authenticated using (smartmaktab_private.is_developer() or smartmaktab_private.has_admin_permission('documents'::text) or (is_active = true));
create policy subscription_doc_subcategories on public.document_subcategories as restrictive for select to authenticated using smartmaktab_private.has_personal_subscription(null::uuid);
create policy doc_tpl_read_auth on public.document_templates as permissive for select to authenticated using (smartmaktab_private.is_developer() or smartmaktab_private.has_admin_permission('documents'::text) or (status = 'published'::text));
create policy subscription_doc_templates on public.document_templates as restrictive for select to authenticated using smartmaktab_private.has_personal_subscription(null::uuid);
create policy library_books_read on public.library_books as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or smartmaktab_private.can_read_org(organization_id));
create policy library_loans_read on public.library_loans as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or smartmaktab_private.can_read_org(organization_id));
create policy organizations_read on public.organizations as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or smartmaktab_private.can_read_org(id) or (smartmaktab_private.is_active_admin_manager() and (smartmaktab_private.has_admin_permission('orgs'::text, region_name) or smartmaktab_private.has_admin_permission('roles'::text, region_name) or smartmaktab_private.has_admin_permission('licenses'::text, region_name) or smartmaktab_private.has_admin_permission('payments'::text, region_name) or smartmaktab_private.has_admin_permission('verifications'::text, region_name))));
create policy payment_fraud_strikes_admin_select on public.payment_fraud_strikes as permissive for select to authenticated using (smartmaktab_private.has_admin_permission('payments'::text, null::text) or smartmaktab_private.has_admin_permission('roles'::text, null::text));
create policy payment_submissions_read on public.payment_submissions as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or smartmaktab_private.can_write_school(organization_id) or smartmaktab_private.has_admin_permission('payments'::text));
create policy quarter_grades_read on public.quarter_grades as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or smartmaktab_private.can_read_org(organization_id));
create policy role_tariffs_read on public.role_tariffs as permissive for select to authenticated using ((is_active = true) or (select smartmaktab_private.is_developer()));
create policy school_licenses_read on public.school_licenses as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or smartmaktab_private.can_read_org(organization_id) or smartmaktab_private.has_admin_permission('licenses'::text) or smartmaktab_private.has_admin_permission('orgs'::text) or smartmaktab_private.has_admin_permission('payments'::text));
create policy memberships_read on public.school_memberships as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or (user_id = (select auth.uid())) or smartmaktab_private.has_admin_permission('roles'::text) or smartmaktab_private.has_admin_permission('verifications'::text));
create policy records_read on public.school_records as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or ((deleted_at is null) and smartmaktab_private.can_read_org(organization_id)));
create policy school_students_read on public.school_students as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or ((deleted_at is null) and smartmaktab_private.can_read_org(organization_id)));
create policy read_summary on public.school_summary_revisions as permissive for select to authenticated using (smartmaktab_private.summary_allowed(organization_id, 'director'::text) or ((status <> 'draft'::text) and smartmaktab_private.summary_allowed(organization_id, 'maorif'::text)));
create policy student_update_requests_read on public.student_update_requests as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or smartmaktab_private.can_read_org(organization_id));
create policy subscription_plans_read on public.subscription_plans as permissive for select to authenticated using ((is_active = true) or (select smartmaktab_private.is_developer()));
create policy tajikistan_locations_read on public.tajikistan_locations as permissive for select to authenticated using true;
create policy teacher_workloads_read on public.teacher_workloads as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or smartmaktab_private.can_read_org(organization_id));
create policy user_device_sessions_read on public.user_device_sessions as permissive for select to authenticated using ((user_id = (select auth.uid())) or (select smartmaktab_private.is_developer()) or smartmaktab_private.has_admin_permission('roles'::text));
create policy subscription_doc_folders on public.user_document_folders as restrictive for select to authenticated using smartmaktab_private.has_personal_subscription(null::uuid);
create policy user_doc_folders_own on public.user_document_folders as permissive for select to authenticated using ((user_id = auth.uid()) or smartmaktab_private.is_developer());
create policy subscription_doc_items on public.user_document_items as restrictive for select to authenticated using smartmaktab_private.has_personal_subscription(null::uuid);
create policy user_doc_items_own on public.user_document_items as permissive for select to authenticated using ((user_id = auth.uid()) or smartmaktab_private.is_developer());
create policy user_notifications_own_select on public.user_notifications as permissive for select to authenticated using (user_id = auth.uid());
create policy user_notifications_own_update on public.user_notifications as permissive for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy user_profiles_read on public.user_profiles as permissive for select to authenticated using ((user_id = (select auth.uid())) or (select smartmaktab_private.is_developer()) or smartmaktab_private.has_admin_permission('roles'::text) or smartmaktab_private.has_admin_permission('verifications'::text));
create policy verification_submissions_read on public.verification_submissions as permissive for select to authenticated using ((select smartmaktab_private.is_developer()) or smartmaktab_private.can_write_school(organization_id) or ((maorif_status <> 'not_sent'::text) and smartmaktab_private.can_review_school_as_authority(organization_id)));

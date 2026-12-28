-- Триггеры SmartMaktab, извлечены автоматически из supabase/migrations/*.sql
-- Проверено по живой базе 2026-12-28: всего 18 триггеров (см. LIVE_VERIFICATION_2026-12-28.txt)

-- source: supabase/migrations/20261124000100_dev_read_only.sql
create trigger audit_organizations after insert or update or delete on public.organizations for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261124000100_dev_read_only.sql
create trigger audit_memberships after insert or update or delete on public.school_memberships for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261124000100_dev_read_only.sql
create trigger audit_records after insert or update or delete on public.school_records for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261124000100_dev_read_only.sql
create trigger audit_developers after insert or update or delete on smartmaktab_private.platform_developers for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261125000100_summary_review.sql
create trigger audit_summary after insert or update or delete on public.school_summary_revisions for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261125000200_roles_library_licensing.sql
create trigger audit_library_books after insert or update or delete on public.library_books for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261125000200_roles_library_licensing.sql
create trigger audit_library_loans after insert or update or delete on public.library_loans for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261125000200_roles_library_licensing.sql
create trigger audit_school_licenses after insert or update or delete on public.school_licenses for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261125000200_roles_library_licensing.sql
create trigger audit_payment_submissions after insert or update or delete on public.payment_submissions for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261125000300_payment_tariffs_tx_unique.sql
create trigger audit_subscription_plans after insert or update or delete on public.subscription_plans for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261126000100_fix_grants_seed_and_content.sql
create trigger audit_content_pack_revisions after insert or update or delete on public.content_pack_revisions for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261126000200_role_tariffs_quotas_devices_cleanup.sql
create trigger audit_user_device_sessions after insert or update or delete on public.user_device_sessions for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261126000400_phase2_registries_payroll_grades_verification_hierarchy.sql
create trigger sync_school_scope_trg after insert or update of parent_id on public.organizations for each row execute function smartmaktab_private.sync_school_summary_scope();

-- source: supabase/migrations/20261126000400_phase2_registries_payroll_grades_verification_hierarchy.sql
create trigger audit_verification_submissions after insert or update or delete on public.verification_submissions for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261201000100_stage4_admin_managers_students_tahlil.sql
create trigger audit_admin_managers after insert or update or delete on public.admin_managers for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261201000100_stage4_admin_managers_students_tahlil.sql
create trigger audit_student_update_requests after insert or update or delete on public.student_update_requests for each row execute function smartmaktab_private.audit_write();

-- source: supabase/migrations/20261205000100_single_latest_receipt_image_and_unread_notifications.sql
create trigger trg_prune_previous_user_receipt_images after insert or update of receipt_image_data on public.payment_submissions for each row when (new.receipt_image_data is not null and length(new.receipt_image_data) > 0) execute function smartmaktab_private.prune_previous_user_receipt_images();

-- source: supabase/migrations/20261208000100_personal_subscription_admin_controls.sql
create trigger subscription_test_payment_verified after insert or update of status on public.payment_submissions for each row execute function smartmaktab_private.unlock_subscription_test_on_verified_payment();

-- SmartMaktab — schema snapshot, part 8: триггеры и гранты.
-- Источник: pg_trigger и information_schema.role_table_grants живой базы waorfkkavzzpbrsvjjln,
-- снято только чтением 2026-12-13.

-- ===================== Триггеры =====================
-- В схеме приложения живёт ровно один не-внутренний триггер.
-- Остальная аудитория изменений пишется из функций (см. 07_functions.sql).
create trigger audit_developers after insert or delete or update on smartmaktab_private.platform_developers
  for each row execute function smartmaktab_private.audit_write();

-- ===================== Гранты на таблицы =====================
-- anon не имеет ни одного гранта ни в public, ни в smartmaktab_private.
-- Владение: postgres (в роли владельца схемы) — у него полный набор прав.
-- Политики RLS (06_rls.sql) дополнительно сужают доступ роли authenticated.

-- role authenticated, схема public: только чтение (запись идёт через SECURITY DEFINER RPC).
grant select on
  public.accountant_payroll_configs,
  public.admin_managers,
  public.audit_events,
  public.content_pack_revisions,
  public.document_categories,
  public.document_print_audit,
  public.document_subcategories,
  public.document_templates,
  public.library_books,
  public.library_loans,
  public.payment_fraud_strikes,
  public.payment_submissions,
  public.quarter_grades,
  public.role_tariffs,
  public.school_licenses,
  public.school_students,
  public.school_summary_revisions,
  public.student_update_requests,
  public.subscription_plans,
  public.tajikistan_locations,
  public.teacher_workloads,
  public.user_device_sessions,
  public.user_document_folders,
  public.user_document_items,
  public.user_notifications,
  public.user_profiles,
  public.verification_submissions
to authenticated;

-- Единственный write-грант у authenticated: пользователь сам отмечает уведомление прочитанным.
grant update on public.user_notifications to authenticated;

-- Таблицы без грантов у authenticated (доступ только через RPC/владельца):
--   public.account_verification_requests, public.organizations, public.school_memberships,
--   public.school_records, public.user_local_documents, public.user_local_document_revisions.
-- Для них RLS-политики тоже есть, но прямой доступ роли не выдан.

-- role service_role, схема public: полный DML по каталогу документов и пользовательским папкам.
grant select, insert, update, delete, references, trigger, truncate on
  public.document_categories,
  public.document_subcategories,
  public.document_templates,
  public.document_print_audit,
  public.user_document_folders,
  public.user_document_items
to service_role;
grant references, trigger, truncate on
  public.payment_fraud_strikes,
  public.user_notifications
to service_role;

-- Схема smartmaktab_private: ни anon, ни authenticated не имеют грантов.
-- Доступ только у postgres (владелец схемы) и через SECURITY DEFINER функции.

-- SmartMaktab — schema snapshot, part 5: первичные ключи, уникальные, внешние ключи и CHECK-ограничения.
-- Источник: pg_get_constraintdef() живой базы waorfkkavzzpbrsvjjln, снято только чтением 2026-12-13.
-- Всего 289 ограничений в 39 таблицах; порядок — как в каталоге.

-- account_verification_requests
alter table public.account_verification_requests add constraint account_verification_requests_birth_date_check check ((birth_date ~ '^\d{2}\.\d{2}\.\d{4}$'::text));
alter table public.account_verification_requests add constraint account_verification_requests_full_name_check check (((length(btrim(full_name)) >= 3) and (length(btrim(full_name)) <= 160)));
alter table public.account_verification_requests add constraint account_verification_requests_membership_id_fkey foreign key (membership_id) references public.school_memberships(id) on delete cascade;
alter table public.account_verification_requests add constraint account_verification_requests_membership_id_key unique (membership_id);
alter table public.account_verification_requests add constraint account_verification_requests_organization_id_fkey foreign key (organization_id) references public.organizations(id) on delete cascade;
alter table public.account_verification_requests add constraint account_verification_requests_passport_number_check check (((length(btrim(passport_number)) >= 4) and (length(btrim(passport_number)) <= 40)));
alter table public.account_verification_requests add constraint account_verification_requests_phone_check check (((length(btrim(phone)) >= 7) and (length(btrim(phone)) <= 32)));
alter table public.account_verification_requests add constraint account_verification_requests_pkey primary key (id);
alter table public.account_verification_requests add constraint account_verification_requests_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;

-- accountant_payroll_configs
alter table public.accountant_payroll_configs add constraint accountant_payroll_configs_base_rate_18h_tjs_check check ((base_rate_18h_tjs >= (0)::numeric));
alter table public.accountant_payroll_configs add constraint accountant_payroll_configs_class_leadership_tjs_check check ((class_leadership_tjs >= (0)::numeric));
alter table public.accountant_payroll_configs add constraint accountant_payroll_configs_income_tax_pct_check check (((income_tax_pct >= (0)::numeric) and (income_tax_pct <= (60)::numeric)));
alter table public.accountant_payroll_configs add constraint accountant_payroll_configs_notebook_check_tjs_check check ((notebook_check_tjs >= (0)::numeric));
alter table public.accountant_payroll_configs add constraint accountant_payroll_configs_organization_id_organization_ki_fkey foreign key (organization_id, organization_kind) references public.organizations(id, kind);
alter table public.accountant_payroll_configs add constraint accountant_payroll_configs_pkey primary key (organization_id);
alter table public.accountant_payroll_configs add constraint accountant_payroll_configs_social_tax_pct_check check (((social_tax_pct >= (0)::numeric) and (social_tax_pct <= (40)::numeric)));
alter table public.accountant_payroll_configs add constraint accountant_payroll_configs_updated_by_fkey foreign key (updated_by) references auth.users(id) on delete set null;

-- admin_managers
alter table public.admin_managers add constraint admin_managers_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.admin_managers add constraint admin_managers_full_name_check check ((length(full_name) <= 160));
alter table public.admin_managers add constraint admin_managers_login_name_check check ((length(login_name) <= 160));
alter table public.admin_managers add constraint admin_managers_notes_check check ((length(notes) <= 400));
alter table public.admin_managers add constraint admin_managers_pkey primary key (user_id);
alter table public.admin_managers add constraint admin_managers_region_scope_check check (((region_scope is null) or (length(btrim(region_scope)) <= 120)));
alter table public.admin_managers add constraint admin_managers_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;

-- audit_events
alter table public.audit_events add constraint audit_events_action_check check ((action = any (array['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])));
alter table public.audit_events add constraint audit_events_pkey primary key (id);

-- content_pack_revisions
alter table public.content_pack_revisions add constraint content_pack_revisions_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.content_pack_revisions add constraint content_pack_revisions_payload_check check ((jsonb_typeof(payload) = 'object'::text));
alter table public.content_pack_revisions add constraint content_pack_revisions_pkey primary key (id);
alter table public.content_pack_revisions add constraint content_pack_revisions_sequence_check check ((sequence >= 1));
alter table public.content_pack_revisions add constraint content_pack_revisions_sequence_key unique (sequence);

-- document_categories
alter table public.document_categories add constraint document_categories_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.document_categories add constraint document_categories_pkey primary key (id);
alter table public.document_categories add constraint document_categories_title_tg_check check (((char_length(btrim(title_tg)) >= 1) and (char_length(btrim(title_tg)) <= 140)));

-- document_print_audit
alter table public.document_print_audit add constraint document_print_audit_folder_item_id_fkey foreign key (folder_item_id) references public.user_document_items(id) on delete set null;
alter table public.document_print_audit add constraint document_print_audit_organization_id_fkey foreign key (organization_id) references public.organizations(id) on delete set null;
alter table public.document_print_audit add constraint document_print_audit_pkey primary key (id);
alter table public.document_print_audit add constraint document_print_audit_template_id_fkey foreign key (template_id) references public.document_templates(id) on delete set null;
alter table public.document_print_audit add constraint document_print_audit_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;

-- document_subcategories
alter table public.document_subcategories add constraint document_subcategories_category_id_fkey foreign key (category_id) references public.document_categories(id) on delete cascade;
alter table public.document_subcategories add constraint document_subcategories_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.document_subcategories add constraint document_subcategories_pkey primary key (id);
alter table public.document_subcategories add constraint document_subcategories_title_tg_check check (((char_length(btrim(title_tg)) >= 1) and (char_length(btrim(title_tg)) <= 140)));

-- document_templates
alter table public.document_templates add constraint document_templates_category_id_fkey foreign key (category_id) references public.document_categories(id) on delete cascade;
alter table public.document_templates add constraint document_templates_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.document_templates add constraint document_templates_doc_format_check check ((doc_format = any (array['word'::text, 'pdf'::text])));
alter table public.document_templates add constraint document_templates_edit_mode_check check ((edit_mode = any (array['full'::text, 'fields_only'::text])));
alter table public.document_templates add constraint document_templates_lang_check check ((lang = any (array['tg'::text, 'ru'::text, 'both'::text])));
alter table public.document_templates add constraint document_templates_page_orientation_check check ((page_orientation = any (array['portrait'::text, 'landscape'::text])));
alter table public.document_templates add constraint document_templates_pdf_size_bytes_check check ((pdf_size_bytes >= 0));
alter table public.document_templates add constraint document_templates_pdf_storage_path_check check ((length(pdf_storage_path) <= 400));
alter table public.document_templates add constraint document_templates_pkey primary key (id);
alter table public.document_templates add constraint document_templates_status_check check ((status = any (array['draft'::text, 'published'::text])));
alter table public.document_templates add constraint document_templates_subcategory_id_fkey foreign key (subcategory_id) references public.document_subcategories(id) on delete cascade;
alter table public.document_templates add constraint document_templates_title_tg_check check (((char_length(btrim(title_tg)) >= 1) and (char_length(btrim(title_tg)) <= 180)));

-- library_books
alter table public.library_books add constraint library_books_author_check check ((length(author) <= 160));
alter table public.library_books add constraint library_books_check check (((available_copies >= 0) and (available_copies <= total_copies)));
alter table public.library_books add constraint library_books_inventory_code_check check (((length(btrim(inventory_code)) >= 1) and (length(btrim(inventory_code)) <= 60)));
alter table public.library_books add constraint library_books_organization_id_inventory_code_key unique (organization_id, inventory_code);
alter table public.library_books add constraint library_books_organization_id_school_kind_fkey foreign key (organization_id, school_kind) references public.organizations(id, kind) on delete cascade;
alter table public.library_books add constraint library_books_pkey primary key (id);
alter table public.library_books add constraint library_books_title_check check (((length(btrim(title)) >= 1) and (length(btrim(title)) <= 200)));
alter table public.library_books add constraint library_books_total_copies_check check (((total_copies >= 1) and (total_copies <= 10000)));

-- library_loans
alter table public.library_loans add constraint library_loans_book_id_fkey foreign key (book_id) references public.library_books(id) on delete restrict;
alter table public.library_loans add constraint library_loans_check check ((due_on >= issued_on));
alter table public.library_loans add constraint library_loans_check1 check (((status = 'returned'::text) = (returned_on is not null)));
alter table public.library_loans add constraint library_loans_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.library_loans add constraint library_loans_organization_id_school_kind_fkey foreign key (organization_id, school_kind) references public.organizations(id, kind) on delete cascade;
alter table public.library_loans add constraint library_loans_pkey primary key (id);
alter table public.library_loans add constraint library_loans_reader_code_check check (((length(btrim(reader_code)) >= 1) and (length(btrim(reader_code)) <= 60)));
alter table public.library_loans add constraint library_loans_reader_name_check check ((length(reader_name) <= 160));
alter table public.library_loans add constraint library_loans_status_check check ((status = any (array['out'::text, 'returned'::text])));

-- organizations
alter table public.organizations add constraint organizations_authority_tier_check check ((authority_tier = any (array['raesat'::text, 'maorif'::text])));
alter table public.organizations add constraint organizations_district_name_check check (((district_name is null) or ((length(btrim(district_name)) >= 1) and (length(btrim(district_name)) <= 120))));
alter table public.organizations add constraint organizations_hierarchy_check check ((((kind = 'school'::text) and (parent_id is distinct from id)) or ((kind = 'education_authority'::text) and ((authority_tier is distinct from 'raesat'::text) or (parent_id is null)) and (parent_id is distinct from id))));
alter table public.organizations add constraint organizations_id_kind_key unique (id, kind);
alter table public.organizations add constraint organizations_jamoat_name_check check (((jamoat_name is null) or ((length(btrim(jamoat_name)) >= 1) and (length(btrim(jamoat_name)) <= 120))));
alter table public.organizations add constraint organizations_kind_check check ((kind = any (array['school'::text, 'education_authority'::text])));
alter table public.organizations add constraint organizations_name_check check (((length(btrim(name)) >= 1) and (length(btrim(name)) <= 160)));
alter table public.organizations add constraint organizations_parent_id_parent_kind_fkey foreign key (parent_id, parent_kind) references public.organizations(id, kind);
alter table public.organizations add constraint organizations_pkey primary key (id);
alter table public.organizations add constraint organizations_region_name_check check (((region_name is null) or ((length(btrim(region_name)) >= 1) and (length(btrim(region_name)) <= 120))));
alter table public.organizations add constraint organizations_school_code_check check (((school_code is null) or ((length(btrim(school_code)) >= 1) and (length(btrim(school_code)) <= 40))));
alter table public.organizations add constraint organizations_tier_kind_chk check (((kind = 'education_authority'::text) or (authority_tier is null)));
alter table public.organizations add constraint organizations_verification_status_check check ((verification_status = any (array['pending'::text, 'verified'::text, 'rejected'::text])));
alter table public.organizations add constraint organizations_village_name_check check (((village_name is null) or ((length(btrim(village_name)) >= 1) and (length(btrim(village_name)) <= 120))));

-- payment_fraud_strikes
alter table public.payment_fraud_strikes add constraint payment_fraud_strikes_organization_id_fkey foreign key (organization_id) references public.organizations(id) on delete set null;
alter table public.payment_fraud_strikes add constraint payment_fraud_strikes_pkey primary key (id);
alter table public.payment_fraud_strikes add constraint payment_fraud_strikes_reason_check check ((reason = any (array['duplicate_other_user'::text, 'before_account_created'::text, 'wrong_recipient'::text, 'manual_admin'::text])));

-- payment_submissions
alter table public.payment_submissions add constraint payment_submissions_amount_declared_check check (((amount_declared is null) or (amount_declared >= (0)::numeric)));
alter table public.payment_submissions add constraint payment_submissions_currency_check check ((currency = any (array['TJS'::text, 'USD'::text, 'RUB'::text])));
alter table public.payment_submissions add constraint payment_submissions_ocr_payload_check check ((jsonb_typeof(ocr_payload) = 'object'::text));
alter table public.payment_submissions add constraint payment_submissions_ocr_text_check check ((length(ocr_text) <= 8000));
alter table public.payment_submissions add constraint payment_submissions_organization_id_fkey foreign key (organization_id) references public.organizations(id) on delete cascade;
alter table public.payment_submissions add constraint payment_submissions_pkey primary key (id);
alter table public.payment_submissions add constraint payment_submissions_provider_code_check check (((length(btrim(provider_code)) >= 1) and (length(btrim(provider_code)) <= 40)));
alter table public.payment_submissions add constraint payment_submissions_receipt_hash_check check ((receipt_hash ~ '^[a-f0-9]{64}$'::text));
alter table public.payment_submissions add constraint payment_submissions_receipt_hash_key unique (receipt_hash);
alter table public.payment_submissions add constraint payment_submissions_review_note_check check ((length(review_note) <= 400));
alter table public.payment_submissions add constraint payment_submissions_reviewed_by_fkey foreign key (reviewed_by) references auth.users(id) on delete set null;
alter table public.payment_submissions add constraint payment_submissions_status_check check ((status = any (array['pending'::text, 'verified'::text, 'rejected'::text, 'underpaid'::text])));
alter table public.payment_submissions add constraint payment_submissions_storage_pack_count_check check (((storage_pack_count >= 0) and (storage_pack_count <= 20)));
alter table public.payment_submissions add constraint payment_submissions_submitted_by_fkey foreign key (submitted_by) references auth.users(id) on delete cascade;

-- quarter_grades
alter table public.quarter_grades add constraint quarter_grades_absent_hours_check check (((absent_hours >= 0) and (absent_hours <= 1000)));
alter table public.quarter_grades add constraint quarter_grades_class_code_check check (((length(btrim(class_code)) >= 1) and (length(btrim(class_code)) <= 12)));
alter table public.quarter_grades add constraint quarter_grades_grade_check check (((grade is null) or ((grade >= (0)::numeric) and (grade <= (10)::numeric))));
alter table public.quarter_grades add constraint quarter_grades_organization_id_organization_kind_fkey foreign key (organization_id, organization_kind) references public.organizations(id, kind);
alter table public.quarter_grades add constraint quarter_grades_organization_id_year_start_period_class_code_key unique (organization_id, year_start, period, class_code, subject, student_name);
alter table public.quarter_grades add constraint quarter_grades_period_check check ((period = any (array['q1'::text, 'q2'::text, 'h1'::text, 'q3'::text, 'q4'::text, 'h2'::text, 'year'::text])));
alter table public.quarter_grades add constraint quarter_grades_pkey primary key (id);
alter table public.quarter_grades add constraint quarter_grades_student_id_fkey foreign key (student_id) references public.school_students(id) on delete set null;
alter table public.quarter_grades add constraint quarter_grades_student_name_check check (((length(btrim(student_name)) >= 1) and (length(btrim(student_name)) <= 180)));
alter table public.quarter_grades add constraint quarter_grades_subject_check check (((length(btrim(subject)) >= 1) and (length(btrim(subject)) <= 120)));
alter table public.quarter_grades add constraint quarter_grades_updated_by_fkey foreign key (updated_by) references auth.users(id) on delete set null;
alter table public.quarter_grades add constraint quarter_grades_year_start_check check (((year_start >= 2000) and (year_start <= 2099)));

-- role_tariffs
alter table public.role_tariffs add constraint role_tariffs_access_role_check check ((access_role = any (array['school_admin'::text, 'director'::text, 'deputy'::text, 'staff'::text, 'teacher'::text, 'authority_viewer'::text, 'maorif'::text])));
alter table public.role_tariffs add constraint role_tariffs_base_price_tjs_check check ((base_price_tjs >= (0)::numeric));
alter table public.role_tariffs add constraint role_tariffs_default_max_devices_check check (((default_max_devices >= 1) and (default_max_devices <= 40)));
alter table public.role_tariffs add constraint role_tariffs_duration_days_check check (((duration_days >= 1) and (duration_days <= 3650)));
alter table public.role_tariffs add constraint role_tariffs_extra_price_tjs_check check ((extra_price_tjs >= (0)::numeric));
alter table public.role_tariffs add constraint role_tariffs_group_code_check check ((group_code = any (array['school'::text, 'office'::text, 'raesat'::text])));
alter table public.role_tariffs add constraint role_tariffs_pkey primary key (position_code);
alter table public.role_tariffs add constraint role_tariffs_position_code_check check ((position_code ~ '^[a-z0-9-]{2,80}$'::text));
alter table public.role_tariffs add constraint role_tariffs_title_ru_check check (((length(btrim(title_ru)) >= 1) and (length(btrim(title_ru)) <= 160)));
alter table public.role_tariffs add constraint role_tariffs_title_tg_check check (((length(btrim(title_tg)) >= 1) and (length(btrim(title_tg)) <= 160)));
alter table public.role_tariffs add constraint role_tariffs_updated_by_fkey foreign key (updated_by) references auth.users(id) on delete set null;

-- school_licenses
alter table public.school_licenses add constraint school_licenses_default_max_devices_check check (((default_max_devices >= 1) and (default_max_devices <= 40)));
alter table public.school_licenses add constraint school_licenses_grace_days_check check (((grace_days >= 0) and (grace_days <= 90)));
alter table public.school_licenses add constraint school_licenses_id_key unique (id);
alter table public.school_licenses add constraint school_licenses_max_accounts_check check (((max_accounts >= 1) and (max_accounts <= 1000)));
alter table public.school_licenses add constraint school_licenses_max_positions_per_account_check check (((max_positions_per_account >= 1) and (max_positions_per_account <= 20)));
alter table public.school_licenses add constraint school_licenses_notes_check check ((length(notes) <= 400));
alter table public.school_licenses add constraint school_licenses_organization_id_fkey foreign key (organization_id) references public.organizations(id) on delete cascade;
alter table public.school_licenses add constraint school_licenses_pkey primary key (organization_id);
alter table public.school_licenses add constraint school_licenses_plan_code_check check (((length(btrim(plan_code)) >= 1) and (length(btrim(plan_code)) <= 60)));
alter table public.school_licenses add constraint school_licenses_status_check check ((status = any (array['trial'::text, 'active'::text, 'grace'::text, 'expired'::text, 'suspended'::text])));
alter table public.school_licenses add constraint school_licenses_updated_by_fkey foreign key (updated_by) references auth.users(id) on delete set null;

-- school_memberships
alter table public.school_memberships add constraint school_memberships_extras_quota_chk check ((coalesce(array_length(extra_positions, 1), 0) <= max_extra_positions));
alter table public.school_memberships add constraint school_memberships_max_devices_check check (((max_devices >= 1) and (max_devices <= 40)));
alter table public.school_memberships add constraint school_memberships_max_extra_positions_check check (((max_extra_positions >= 0) and (max_extra_positions <= 19)));
alter table public.school_memberships add constraint school_memberships_organization_id_organization_kind_fkey foreign key (organization_id, organization_kind) references public.organizations(id, kind);
alter table public.school_memberships add constraint school_memberships_pkey primary key (id);
alter table public.school_memberships add constraint school_memberships_primary_position_fkey foreign key (primary_position) references public.role_tariffs(position_code);
alter table public.school_memberships add constraint school_memberships_role_check check ((role = any (array['school_admin'::text, 'director'::text, 'deputy'::text, 'staff'::text, 'teacher'::text, 'authority_viewer'::text, 'maorif'::text])));
alter table public.school_memberships add constraint school_memberships_storage_pack_count_check check (((storage_pack_count >= 0) and (storage_pack_count <= 20)));
alter table public.school_memberships add constraint school_memberships_subscription_months_check check (((subscription_months >= 1) and (subscription_months <= 24)));
alter table public.school_memberships add constraint school_memberships_subscription_status_check check ((subscription_status = any (array['trial'::text, 'active'::text, 'expired'::text, 'suspended'::text])));
alter table public.school_memberships add constraint school_memberships_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.school_memberships add constraint school_memberships_user_id_organization_id_key unique (user_id, organization_id);
alter table public.school_memberships add constraint school_memberships_verification_note_check check ((length(verification_note) <= 500));
alter table public.school_memberships add constraint school_memberships_verification_status_check check ((verification_status = any (array['unverified'::text, 'pending'::text, 'verified'::text, 'rejected'::text])));
alter table public.school_memberships add constraint school_memberships_verified_by_fkey foreign key (verified_by) references auth.users(id) on delete set null;

-- school_records
alter table public.school_records add constraint school_records_organization_id_organization_kind_fkey foreign key (organization_id, organization_kind) references public.organizations(id, kind);
alter table public.school_records add constraint school_records_payload_check check ((jsonb_typeof(payload) = 'object'::text));
alter table public.school_records add constraint school_records_pkey primary key (id);
alter table public.school_records add constraint school_records_record_type_check check ((record_type = any (array['staff'::text, 'document'::text, 'plan'::text, 'task'::text, 'meeting'::text, 'source'::text, 'schedule'::text, 'quality_report'::text, 'lesson_plan'::text, 'director_plan'::text, 'library_report'::text, 'student_registry'::text, 'teacher_workload'::text, 'payroll_run'::text, 'quarter_grades'::text, 'verification_submission'::text, 'other'::text])));
alter table public.school_records add constraint school_records_title_check check (((length(btrim(title)) >= 1) and (length(btrim(title)) <= 240)));
alter table public.school_records add constraint school_records_updated_by_fkey foreign key (updated_by) references auth.users(id) on delete set null;

-- school_students
alter table public.school_students add constraint school_students_birth_year_check check (((birth_year is null) or ((birth_year >= 1995) and (birth_year <= 2026))));
alter table public.school_students add constraint school_students_class_code_check check (((length(btrim(class_code)) >= 1) and (length(btrim(class_code)) <= 12)));
alter table public.school_students add constraint school_students_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.school_students add constraint school_students_extra_data_check check ((jsonb_typeof(extra_data) = 'object'::text));
alter table public.school_students add constraint school_students_full_name_check check (((length(btrim(full_name)) >= 1) and (length(btrim(full_name)) <= 180)));
alter table public.school_students add constraint school_students_gender_check check ((gender = any (array[''::text, 'male'::text, 'female'::text])));
alter table public.school_students add constraint school_students_guardian_name_check check ((length(guardian_name) <= 160));
alter table public.school_students add constraint school_students_guardian_phone_check check ((length(guardian_phone) <= 40));
alter table public.school_students add constraint school_students_organization_id_organization_kind_fkey foreign key (organization_id, organization_kind) references public.organizations(id, kind);
alter table public.school_students add constraint school_students_pkey primary key (id);
alter table public.school_students add constraint school_students_status_check check ((status = any (array['active'::text, 'transferred'::text, 'graduated'::text])));
alter table public.school_students add constraint school_students_student_code_check check ((length(student_code) <= 40));
alter table public.school_students add constraint school_students_updated_by_fkey foreign key (updated_by) references auth.users(id) on delete set null;

-- school_summary_revisions
alter table public.school_summary_revisions add constraint school_summary_revisions_check check (((assessed >= 0) and (assessed <= enrolled)));
alter table public.school_summary_revisions add constraint school_summary_revisions_check1 check (((passed >= 0) and (passed <= assessed)));
alter table public.school_summary_revisions add constraint school_summary_revisions_check2 check (((quality >= 0) and (quality <= passed)));
alter table public.school_summary_revisions add constraint school_summary_revisions_check3 check (((status = 'changes'::text) = (reason is not null)));
alter table public.school_summary_revisions add constraint school_summary_revisions_enrolled_check check (((enrolled >= 1) and (enrolled <= 99999)));
alter table public.school_summary_revisions add constraint school_summary_revisions_organization_id_school_kind_fkey foreign key (organization_id, school_kind) references public.organizations(id, kind);
alter table public.school_summary_revisions add constraint school_summary_revisions_organization_id_year_start_period__key unique (organization_id, year_start, period, version);
alter table public.school_summary_revisions add constraint school_summary_revisions_period_check check ((period = any (array['q1'::text, 'q2'::text, 'h1'::text, 'q3'::text, 'q4'::text, 'h2'::text, 'year'::text])));
alter table public.school_summary_revisions add constraint school_summary_revisions_pkey primary key (id);
alter table public.school_summary_revisions add constraint school_summary_revisions_reason_check check ((reason = any (array['verify_totals'::text, 'missing_period'::text, 'confirm_scope'::text, 'other_requires_contact'::text])));
alter table public.school_summary_revisions add constraint school_summary_revisions_status_check check ((status = any (array['draft'::text, 'submitted'::text, 'changes'::text, 'approved'::text])));
alter table public.school_summary_revisions add constraint school_summary_revisions_version_check check (((version >= 1) and (version <= 100)));
alter table public.school_summary_revisions add constraint school_summary_revisions_year_start_check check (((year_start >= 2000) and (year_start <= 2099)));

-- student_update_requests
alter table public.student_update_requests add constraint student_update_requests_action_type_check check ((action_type = any (array['import'::text, 'add'::text, 'update'::text, 'delete'::text])));
alter table public.student_update_requests add constraint student_update_requests_class_code_check check ((length(class_code) <= 24));
alter table public.student_update_requests add constraint student_update_requests_organization_id_organization_kind_fkey foreign key (organization_id, organization_kind) references public.organizations(id, kind);
alter table public.student_update_requests add constraint student_update_requests_pkey primary key (id);
alter table public.student_update_requests add constraint student_update_requests_requested_by_fkey foreign key (requested_by) references auth.users(id) on delete set null;
alter table public.student_update_requests add constraint student_update_requests_requested_by_name_check check ((length(requested_by_name) <= 160));
alter table public.student_update_requests add constraint student_update_requests_requested_by_position_check check ((length(requested_by_position) <= 120));
alter table public.student_update_requests add constraint student_update_requests_review_note_check check ((length(review_note) <= 400));
alter table public.student_update_requests add constraint student_update_requests_reviewed_by_fkey foreign key (reviewed_by) references auth.users(id) on delete set null;
alter table public.student_update_requests add constraint student_update_requests_reviewed_by_name_check check ((length(reviewed_by_name) <= 160));
alter table public.student_update_requests add constraint student_update_requests_rows_payload_check check ((jsonb_typeof(rows_payload) = 'array'::text));
alter table public.student_update_requests add constraint student_update_requests_status_check check ((status = any (array['pending'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text])));
alter table public.student_update_requests add constraint student_update_requests_summary_text_check check ((length(summary_text) <= 400));

-- subscription_plans
alter table public.subscription_plans add constraint subscription_plans_code_check check ((code ~ '^[a-z0-9_-]{2,40}$'::text));
alter table public.subscription_plans add constraint subscription_plans_code_key unique (code);
alter table public.subscription_plans add constraint subscription_plans_duration_days_check check (((duration_days >= 1) and (duration_days <= 3650)));
alter table public.subscription_plans add constraint subscription_plans_pkey primary key (id);
alter table public.subscription_plans add constraint subscription_plans_price_tjs_check check ((price_tjs >= (0)::numeric));
alter table public.subscription_plans add constraint subscription_plans_recipient_account_check check ((recipient_account ~ '^[0-9]{9,15}$'::text));
alter table public.subscription_plans add constraint subscription_plans_recipient_phone_check check (((length(btrim(recipient_phone)) >= 9) and (length(btrim(recipient_phone)) <= 32)));
alter table public.subscription_plans add constraint subscription_plans_title_ru_check check (((length(btrim(title_ru)) >= 1) and (length(btrim(title_ru)) <= 160)));
alter table public.subscription_plans add constraint subscription_plans_title_tg_check check (((length(btrim(title_tg)) >= 1) and (length(btrim(title_tg)) <= 160)));
alter table public.subscription_plans add constraint subscription_plans_updated_by_fkey foreign key (updated_by) references auth.users(id) on delete set null;

-- tajikistan_locations
alter table public.tajikistan_locations add constraint tajikistan_locations_district_name_check check (((length(btrim(district_name)) >= 1) and (length(btrim(district_name)) <= 120)));
alter table public.tajikistan_locations add constraint tajikistan_locations_jamoat_name_check check ((length(jamoat_name) <= 120));
alter table public.tajikistan_locations add constraint tajikistan_locations_pkey primary key (id);
alter table public.tajikistan_locations add constraint tajikistan_locations_region_name_check check (((length(btrim(region_name)) >= 1) and (length(btrim(region_name)) <= 120)));
alter table public.tajikistan_locations add constraint tajikistan_locations_village_name_check check ((length(village_name) <= 120));

-- teacher_workloads
alter table public.teacher_workloads add constraint teacher_workloads_attestation_year_check check (((attestation_year is null) or ((attestation_year >= 1980) and (attestation_year <= 2099))));
alter table public.teacher_workloads add constraint teacher_workloads_category_check check ((category = any (array['higher'::text, 'first'::text, 'second'::text, 'none'::text])));
alter table public.teacher_workloads add constraint teacher_workloads_notes_check check ((length(notes) <= 400));
alter table public.teacher_workloads add constraint teacher_workloads_organization_id_organization_kind_fkey foreign key (organization_id, organization_kind) references public.organizations(id, kind);
alter table public.teacher_workloads add constraint teacher_workloads_pkey primary key (id);
alter table public.teacher_workloads add constraint teacher_workloads_subject_check check ((length(subject) <= 120));
alter table public.teacher_workloads add constraint teacher_workloads_teacher_name_check check (((length(btrim(teacher_name)) >= 1) and (length(btrim(teacher_name)) <= 160)));
alter table public.teacher_workloads add constraint teacher_workloads_updated_by_fkey foreign key (updated_by) references auth.users(id) on delete set null;
alter table public.teacher_workloads add constraint teacher_workloads_user_id_fkey foreign key (user_id) references auth.users(id) on delete set null;
alter table public.teacher_workloads add constraint teacher_workloads_weekly_hours_check check (((weekly_hours >= (0)::numeric) and (weekly_hours <= (60)::numeric)));

-- user_device_sessions
alter table public.user_device_sessions add constraint user_device_sessions_device_id_check check (((length(btrim(device_id)) >= 8) and (length(btrim(device_id)) <= 128)));
alter table public.user_device_sessions add constraint user_device_sessions_device_kind_check check ((device_kind = any (array['mobile'::text, 'desktop'::text])));
alter table public.user_device_sessions add constraint user_device_sessions_device_label_check check ((length(device_label) <= 160));
alter table public.user_device_sessions add constraint user_device_sessions_organization_id_fkey foreign key (organization_id) references public.organizations(id) on delete cascade;
alter table public.user_device_sessions add constraint user_device_sessions_pkey primary key (id);
alter table public.user_device_sessions add constraint user_device_sessions_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.user_device_sessions add constraint user_device_sessions_user_id_organization_id_device_id_key unique (user_id, organization_id, device_id);

-- user_document_folders
alter table public.user_document_folders add constraint user_document_folders_name_check check (((char_length(btrim(name)) >= 1) and (char_length(btrim(name)) <= 80)));
alter table public.user_document_folders add constraint user_document_folders_pkey primary key (id);
alter table public.user_document_folders add constraint user_document_folders_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;

-- user_document_items
alter table public.user_document_items add constraint user_document_items_folder_id_fkey foreign key (folder_id) references public.user_document_folders(id) on delete cascade;
alter table public.user_document_items add constraint user_document_items_pkey primary key (id);
alter table public.user_document_items add constraint user_document_items_template_id_fkey foreign key (template_id) references public.document_templates(id) on delete cascade;
alter table public.user_document_items add constraint user_document_items_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;

-- user_local_document_revisions
alter table public.user_local_document_revisions add constraint user_local_document_revisions_document_id_fkey foreign key (document_id) references public.user_local_documents(id) on delete cascade;
alter table public.user_local_document_revisions add constraint user_local_document_revisions_pkey primary key (id);
alter table public.user_local_document_revisions add constraint user_local_document_revisions_source_check check ((source = any (array['save'::text, 'conflict_lost'::text, 'conflict_kept'::text, 'delete'::text])));
alter table public.user_local_document_revisions add constraint user_local_document_revisions_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;

-- user_local_documents
alter table public.user_local_documents add constraint user_local_documents_cabinet_id_check check ((cabinet_id ~ '^(school|office|raesat)-[a-z0-9-]{2,80}$'::text));
alter table public.user_local_documents add constraint user_local_documents_client_doc_id_check check (((char_length(client_doc_id) >= 1) and (char_length(client_doc_id) <= 120)));
alter table public.user_local_documents add constraint user_local_documents_client_token_check check (((client_token is null) or ((char_length(client_token) >= 8) and (char_length(client_token) <= 120))));
alter table public.user_local_documents add constraint user_local_documents_conflict_title_check check (((conflict_title is null) or (char_length(conflict_title) <= 180)));
alter table public.user_local_documents add constraint user_local_documents_content_hash_check check ((content_hash ~ '^[a-f0-9]{16,64}$'::text));
alter table public.user_local_documents add constraint user_local_documents_html_check check ((char_length(html) <= 8000000));
alter table public.user_local_documents add constraint user_local_documents_organization_id_fkey foreign key (organization_id) references public.organizations(id) on delete cascade;
alter table public.user_local_documents add constraint user_local_documents_pkey primary key (id);
alter table public.user_local_documents add constraint user_local_documents_title_check check ((char_length(title) <= 180));
alter table public.user_local_documents add constraint user_local_documents_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;

-- user_notifications
alter table public.user_notifications add constraint user_notifications_organization_id_fkey foreign key (organization_id) references public.organizations(id) on delete cascade;
alter table public.user_notifications add constraint user_notifications_pkey primary key (id);

-- user_profiles
alter table public.user_profiles add constraint user_profiles_full_name_check check ((length(full_name) <= 160));
alter table public.user_profiles add constraint user_profiles_pkey primary key (user_id);
alter table public.user_profiles add constraint user_profiles_preferred_lang_check check ((preferred_lang = any (array['tg'::text, 'ru'::text])));
alter table public.user_profiles add constraint user_profiles_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;

-- verification_submissions
alter table public.verification_submissions add constraint verification_submissions_category_check check ((category = any (array['lesson_plan'::text, 'director_plan'::text, 'quality_report'::text, 'grades'::text, 'payroll'::text, 'library_report'::text, 'student_registry'::text, 'document'::text])));
alter table public.verification_submissions add constraint verification_submissions_director_by_fkey foreign key (director_by) references auth.users(id) on delete set null;
alter table public.verification_submissions add constraint verification_submissions_director_note_check check ((length(director_note) <= 500));
alter table public.verification_submissions add constraint verification_submissions_director_status_check check ((director_status = any (array['pending'::text, 'approved'::text, 'rejected'::text, 'changes'::text])));
alter table public.verification_submissions add constraint verification_submissions_maorif_by_fkey foreign key (maorif_by) references auth.users(id) on delete set null;
alter table public.verification_submissions add constraint verification_submissions_maorif_note_check check ((length(maorif_note) <= 500));
alter table public.verification_submissions add constraint verification_submissions_maorif_status_check check ((maorif_status = any (array['not_sent'::text, 'pending'::text, 'approved'::text, 'rejected'::text, 'changes'::text])));
alter table public.verification_submissions add constraint verification_submissions_organization_id_organization_kind_fkey foreign key (organization_id, organization_kind) references public.organizations(id, kind);
alter table public.verification_submissions add constraint verification_submissions_payload_check check ((jsonb_typeof(payload) = 'object'::text));
alter table public.verification_submissions add constraint verification_submissions_period_label_check check ((length(period_label) <= 80));
alter table public.verification_submissions add constraint verification_submissions_pkey primary key (id);
alter table public.verification_submissions add constraint verification_submissions_source_cabinet_check check (((length(btrim(source_cabinet)) >= 1) and (length(btrim(source_cabinet)) <= 80)));
alter table public.verification_submissions add constraint verification_submissions_submitted_by_fkey foreign key (submitted_by) references auth.users(id) on delete cascade;
alter table public.verification_submissions add constraint verification_submissions_submitted_by_name_check check ((length(submitted_by_name) <= 160));
alter table public.verification_submissions add constraint verification_submissions_title_check check (((length(btrim(title)) >= 1) and (length(btrim(title)) <= 240)));

-- smartmaktab_private.local_document_sync_config
alter table smartmaktab_private.local_document_sync_config add constraint local_document_sync_config_id_check check ((id = true));
alter table smartmaktab_private.local_document_sync_config add constraint local_document_sync_config_pkey primary key (id);

-- smartmaktab_private.offline_pair_request_uses
alter table smartmaktab_private.offline_pair_request_uses add constraint offline_pair_request_uses_check check ((expires_at > consumed_at));
alter table smartmaktab_private.offline_pair_request_uses add constraint offline_pair_request_uses_device_id_check check ((device_id ~ '^[a-f0-9]{64}$'::text));
alter table smartmaktab_private.offline_pair_request_uses add constraint offline_pair_request_uses_grant_envelope_check check ((jsonb_typeof(grant_envelope) = 'object'::text));
alter table smartmaktab_private.offline_pair_request_uses add constraint offline_pair_request_uses_pkey primary key (request_id);

-- smartmaktab_private.platform_developers
alter table smartmaktab_private.platform_developers add constraint platform_developers_pkey primary key (user_id);
alter table smartmaktab_private.platform_developers add constraint platform_developers_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade;

-- smartmaktab_private.subscription_admin_audit
alter table smartmaktab_private.subscription_admin_audit add constraint subscription_admin_audit_pkey primary key (id);

-- smartmaktab_private.summary_requests
alter table smartmaktab_private.summary_requests add constraint summary_requests_actor_fkey foreign key (actor) references auth.users(id) on delete cascade;
alter table smartmaktab_private.summary_requests add constraint summary_requests_pkey primary key (actor, request_id);
alter table smartmaktab_private.summary_requests add constraint summary_requests_revision_id_fkey foreign key (revision_id) references public.school_summary_revisions(id);

-- smartmaktab_private.summary_scope
alter table smartmaktab_private.summary_scope add constraint summary_scope_authority_id_authority_kind_fkey foreign key (authority_id, authority_kind) references public.organizations(id, kind);
alter table smartmaktab_private.summary_scope add constraint summary_scope_authority_id_school_id_level_key unique (authority_id, school_id, level);
alter table smartmaktab_private.summary_scope add constraint summary_scope_check check ((school_id <> authority_id));
alter table smartmaktab_private.summary_scope add constraint summary_scope_level_check check ((level = any (array['maorif'::text, 'raesat'::text])));
alter table smartmaktab_private.summary_scope add constraint summary_scope_pkey primary key (school_id, level);
alter table smartmaktab_private.summary_scope add constraint summary_scope_school_id_school_kind_fkey foreign key (school_id, school_kind) references public.organizations(id, kind);

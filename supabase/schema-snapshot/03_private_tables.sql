-- SmartMaktab — schema snapshot, part 3: smartmaktab_private (6 таблиц)
-- Служебная схема приложения: проверки доступа, аудит, квоты.
-- Источник: живая база waorfkkavzzpbrsvjjln, снято только чтением 2026-12-13.

create table smartmaktab_private.local_document_sync_config (id boolean NOT NULL DEFAULT true,
  allow_legacy_rpcs boolean NOT NULL DEFAULT true,
  updated_at timestamp with time zone NOT NULL DEFAULT now());

create table smartmaktab_private.offline_pair_request_uses (request_id uuid NOT NULL,
  device_id text NOT NULL,
  user_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  expires_at timestamp with time zone NOT NULL,
  grant_envelope jsonb NOT NULL,
  consumed_at timestamp with time zone NOT NULL DEFAULT now());

create table smartmaktab_private.platform_developers (user_id uuid NOT NULL);

create table smartmaktab_private.subscription_admin_audit (id bigint NOT NULL,
  membership_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  action text NOT NULL,
  previous_expires_at timestamp with time zone,
  new_expires_at timestamp with time zone,
  previous_test_locked boolean NOT NULL,
  new_test_locked boolean NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now());

create table smartmaktab_private.summary_requests (actor uuid NOT NULL,
  request_id uuid NOT NULL,
  args jsonb NOT NULL,
  revision_id uuid NOT NULL);

create table smartmaktab_private.summary_scope (school_id uuid NOT NULL,
  authority_id uuid NOT NULL,
  level text NOT NULL,
  school_kind text DEFAULT 'school'::text,
  authority_kind text DEFAULT 'education_authority'::text);

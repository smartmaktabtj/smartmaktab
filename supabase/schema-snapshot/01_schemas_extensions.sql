-- SmartMaktab — schema snapshot, part 1
-- Схемы, расширения и последовательности удалённого проекта Supabase.
-- Источник: живая база проекта waorfkkavzzpbrsvjjln (PostgreSQL 17.12.0, ap-southeast-1),
-- снято только чтением (SELECT из pg_catalog / information_schema) 2026-12-13.
-- Это НЕ миграция: файл описывает состояние, а не шаг развёртывания.
-- Полные исходники создания — supabase/migrations/*.sql (38 файлов).

create schema if not exists public;
create schema if not exists smartmaktab_private;

-- Расширения, реально установленные в проекте (версии — на момент снимка).
create extension if not exists plpgsql with schema pg_catalog;      -- 1.0
create extension if not exists "uuid-ossp" with schema extensions;  -- 1.1
create extension if not exists pgcrypto with schema extensions;     -- 1.3
create extension if not exists pg_stat_statements with schema extensions; -- 1.11
create extension if not exists supabase_vault with schema vault;    -- 0.3.2

-- Последовательности (только те, что реально лежат в схеме приложения).
create sequence if not exists public.audit_events_id_seq start with 1 increment by 1 cache 1;
create sequence if not exists public.user_local_document_revisions_id_seq start with 1 increment by 1 cache 1;
create sequence if not exists smartmaktab_private.subscription_admin_audit_id_seq start with 1 increment by 1 cache 1;
-- Замечание: audit_events_id_seq и subscription_admin_audit_id_seq — это последовательности
-- identity-колонок (GENERATED ALWAYS AS IDENTITY). В DDL таблиц такие колонки записаны
-- как `bigint NOT NULL` без DEFAULT, потому что information_schema отдаёт для identity
-- пустой column_default. Настоящее определение — в CREATE TABLE ниже + этот файл.

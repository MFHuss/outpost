-- Creates or updates the database roles (ADR 0022, ADR 0025):
--   __APP_DB_USER__   the API and worker: read and write rows, no schema changes
--   outpost_readonly  a person looking something up: SELECT only
--   outpost_migrate   owns schema changes once migrations stop using the master
--                     user; no login yet
--
-- Run by the migrate task after `prisma migrate deploy`, as the master user.
-- Safe to run on every deploy. __APP_DB_USER__ is replaced with the role name
-- (the db_app_username Terraform variable, default outpost_app) before it runs.
--
-- The role can read and write rows but cannot change the schema, create roles
-- or touch the migration history. On RDS it signs in with an IAM token
-- (rds_iam); on a developer database, where rds_iam does not exist, it is
-- created without that grant and stays unused.

DO $$
DECLARE
  app_user constant text := '__APP_DB_USER__';
  owner_user constant text := current_user;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = app_user) THEN
    EXECUTE format('CREATE ROLE %I WITH LOGIN', app_user);
  END IF;

  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'rds_iam') THEN
    EXECUTE format('GRANT rds_iam TO %I', app_user);
  END IF;

  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), app_user);
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', app_user);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I', app_user);
  EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', app_user);

  -- Tables and sequences that later migrations create (they run as the
  -- master user) get the same grants.
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', owner_user, app_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO %I', owner_user, app_user);

  -- The app never reads or writes the migration history.
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    EXECUTE format('REVOKE ALL ON public._prisma_migrations FROM %I', app_user);
  END IF;

  -- The audit log is append-only. A trigger already refuses UPDATE and DELETE;
  -- this also holds if the trigger is ever dropped.
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_log FROM %I', app_user);
  END IF;

  -- So is the payments ledger (ADR 0031): corrections are new transactions.
  IF to_regclass('public.ledger_entries') IS NOT NULL THEN
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.ledger_entries FROM %I', app_user);
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.ledger_transactions FROM %I', app_user);
  END IF;
END
$$;

-- Read-only role, for looking at data without being able to change it. On RDS
-- it signs in with an IAM token; nothing grants rds-db:connect for it, so only
-- someone with that IAM permission can use it.
DO $$
DECLARE
  ro constant text := 'outpost_readonly';
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = ro) THEN
    EXECUTE format('CREATE ROLE %I WITH LOGIN', ro);
  END IF;

  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'rds_iam') THEN
    EXECUTE format('GRANT rds_iam TO %I', ro);
  END IF;

  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), ro);
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', ro);
  EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA public TO %I', ro);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT ON TABLES TO %I', current_user, ro);
END
$$;

-- Migration role: may create objects, and what it creates is usable by the app
-- and read-only roles. It does not own the existing tables yet, and the migrate
-- task still runs as the master user (ADR 0025 lists what switching needs).
-- Deliberately not granted rds_iam: the master user is made a member below, and
-- inheriting rds_iam would stop it signing in with its password.
DO $$
DECLARE
  app_user constant text := '__APP_DB_USER__';
  ro constant text := 'outpost_readonly';
  migrator constant text := 'outpost_migrate';
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = migrator) THEN
    EXECUTE format('CREATE ROLE %I WITH NOLOGIN', migrator);
  END IF;

  -- Needed to set default privileges on its behalf.
  EXECUTE format('GRANT %I TO %I', migrator, current_user);
  EXECUTE format('GRANT USAGE, CREATE ON SCHEMA public TO %I', migrator);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', migrator, app_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO %I', migrator, app_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT ON TABLES TO %I', migrator, ro);
END
$$;

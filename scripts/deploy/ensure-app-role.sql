-- Creates or updates the application's own Postgres role (ADR 0022).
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
END
$$;

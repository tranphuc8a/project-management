-- Manual rollback of 0013-execution-tty.sql. NOT loaded automatically (`loadMigrations` reads
-- only the files directly inside `migrations/`).
--
-- WHAT IS LOST: the `tty` flag of every execution (rows keep everything else, and from then on
-- behave as pipe executions: a rerun of a former tty execution runs over pipes). Copy the database
-- file first; the application does not back it up for you.
--
-- Run it in one transaction, with the application stopped:
--   BEGIN IMMEDIATE; <this file>; COMMIT;
-- The last statement lets the migration be applied again on the next start.

ALTER TABLE executions DROP COLUMN tty;

DELETE FROM schema_migrations WHERE name = '0013-execution-tty.sql';

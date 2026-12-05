-- Execution in a pseudo-terminal (docs/design/14 §2.3, WP FB-C5).
--
-- Additive only: the new column defaults to 0 (pipe execution, the behaviour from before this
-- migration), so no existing row changes meaning. To undo, run `rollback/0013-down.sql` by hand.

ALTER TABLE executions ADD COLUMN tty INTEGER NOT NULL DEFAULT 0 CHECK (tty IN (0, 1));

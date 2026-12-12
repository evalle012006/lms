-- 021_notifications_retention_idx.sql
-- Index for the notifications retention (clean-up-logs cron + scripts/data-fixes/purge-old-notifications.js),
-- which filter on date_added < cutoff. Without it every delete batch scans the whole table.
-- CONCURRENTLY: no write lock, but it cannot run inside a transaction block
-- (run it as its own statement in psql/DBeaver with auto-commit, not wrapped in BEGIN/COMMIT).
-- Run BEFORE the one-time purge script.

CREATE INDEX CONCURRENTLY IF NOT EXISTS notifications_date_added_idx ON notifications (date_added);

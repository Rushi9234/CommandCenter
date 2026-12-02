-- Up Migration
-- DATA-03: Missing Database Indexes on daily_logs(created_at) and tasks(status)
-- Supports status-filtered task queries (leaderboard, analytics, project task lists)
-- and created_at-ordered daily log queries.

CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_daily_logs_created_at ON daily_logs(created_at);

-- Down Migration

DROP INDEX IF EXISTS idx_tasks_status;
DROP INDEX IF EXISTS idx_daily_logs_created_at;

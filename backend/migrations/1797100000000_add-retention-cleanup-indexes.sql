-- DATA-09: Retention cleanup indexes for read notifications and AI query audit logs
CREATE INDEX IF NOT EXISTS idx_notifications_retention ON notifications(created_at) WHERE read_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_query_audit_retention ON ai_query_audit_logs(created_at);

-- Active requests across all of an account's grants share one concurrency limit.
CREATE INDEX IF NOT EXISTS ai_pending_by_user ON ai_requests(user_id, expires_at) WHERE status='pending';

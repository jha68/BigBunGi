-- All previous successful generations count, including deleted conversations
-- and grants no longer active. Never reset an existing account on login.
CREATE INDEX ai_requests_by_time ON ai_requests(user_id, created_at);
CREATE INDEX ai_live_responses ON ai_requests(user_id,id) WHERE response IS NOT NULL;
CREATE INDEX ai_cancellation_time ON ai_cancellations(created_at);
CREATE INDEX sessions_by_account ON sessions(user_id);
CREATE TABLE ai_beta_deletions (
  subject_key TEXT PRIMARY KEY,
  used INTEGER NOT NULL CHECK(used BETWEEN 0 AND 100),
  last_request INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX ai_beta_expiry ON ai_beta_deletions(expires_at);
CREATE TABLE ai_rejoin_cooldowns (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_request INTEGER NOT NULL
);
-- Aggregate only, no account, IP or prompt. One counter per provider group.
CREATE TABLE ai_provider_budget (
  provider TEXT PRIMARY KEY,
  day INTEGER NOT NULL,
  calls INTEGER NOT NULL
);

-- Protect both Worker versions during the migration / publication interval.
-- 'failed', 'cancelled' and expired attempts still cost provider resources.
CREATE TRIGGER beta_ai_window BEFORE INSERT ON ai_requests
WHEN NEW.status='pending' AND (
  EXISTS (SELECT 1 FROM ai_requests WHERE user_id=NEW.user_id
    AND created_at>unixepoch()-600 LIMIT 1 OFFSET 9)
  OR EXISTS (SELECT 1 FROM ai_rejoin_cooldowns WHERE user_id=NEW.user_id
    AND last_request>unixepoch()-600)
) BEGIN
  SELECT RAISE(IGNORE);
END;
DROP TRIGGER signup_credit;
CREATE TRIGGER signup_credit AFTER INSERT ON users BEGIN
  INSERT INTO credit_grants(id,user_id,kind,amount,remaining) VALUES ('signup:' || NEW.id,NEW.id,'signup',100,100);
END;
UPDATE credit_grants SET remaining=MAX(0,100-MAX(amount-remaining,
    (SELECT COUNT(*) FROM ai_requests a WHERE a.user_id=credit_grants.user_id AND a.status='succeeded'))),
  amount=100
WHERE kind='signup';

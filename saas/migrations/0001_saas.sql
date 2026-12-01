PRAGMA foreign_keys = ON;
CREATE TABLE users (id TEXT PRIMARY KEY, google_sub TEXT NOT NULL UNIQUE, email TEXT NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL, first_subscribed_at INTEGER);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
CREATE INDEX session_expiry ON sessions(expires_at);
CREATE TABLE oauth_states (state_hash TEXT PRIMARY KEY, verifier TEXT NOT NULL, nonce TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE records (user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, data TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, kind));
CREATE TABLE orders (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), product TEXT NOT NULL CHECK(product IN ('ad_free','subscription','renewal')), amount INTEGER NOT NULL CHECK(amount IN (4900,6900)), status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','refunded','failed')), created_at INTEGER NOT NULL, payment_key TEXT UNIQUE, period_start INTEGER, period_end INTEGER, paid_at INTEGER, refunded_at INTEGER);
CREATE UNIQUE INDEX pending_purchase ON orders(user_id, product) WHERE status = 'pending' AND product != 'renewal';
CREATE TABLE subscriptions (user_id TEXT PRIMARY KEY REFERENCES users(id), customer_key TEXT NOT NULL UNIQUE, billing_cipher TEXT, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','cancelling','past_due','ended')), current_order_id TEXT, period_start INTEGER, period_end INTEGER, cancel_at_period_end INTEGER NOT NULL DEFAULT 0);
CREATE TABLE billing_intents (id TEXT PRIMARY KEY REFERENCES orders(id), customer_key TEXT NOT NULL, billing_cipher TEXT);
CREATE TABLE credit_grants (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL CHECK(kind IN ('signup','purchase','monthly')), amount INTEGER NOT NULL, remaining INTEGER NOT NULL CHECK(remaining >= 0), expires_at INTEGER, order_id TEXT UNIQUE REFERENCES orders(id));
CREATE INDEX available_credits ON credit_grants(user_id, expires_at);
CREATE TABLE ai_requests (user_id TEXT NOT NULL REFERENCES users(id), id TEXT NOT NULL, fingerprint TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','succeeded','failed','cancelled')), grant_id TEXT REFERENCES credit_grants(id), response TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY(user_id,id));
CREATE INDEX ai_reservations ON ai_requests(grant_id, status, expires_at);
CREATE TABLE ai_cancellations (user_id TEXT NOT NULL REFERENCES users(id), id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(user_id,id));
CREATE TABLE webhook_events (fingerprint TEXT PRIMARY KEY, order_id TEXT NOT NULL, received_at INTEGER NOT NULL);
CREATE TABLE legacy_imports (source TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), backup_sha256 TEXT NOT NULL, imported_at INTEGER NOT NULL);
CREATE TRIGGER signup_credit AFTER INSERT ON users BEGIN
  INSERT INTO credit_grants(id,user_id,kind,amount,remaining) VALUES ('signup:' || NEW.id,NEW.id,'signup',10,10);
END;
CREATE TRIGGER successful_ai AFTER UPDATE OF status ON ai_requests WHEN OLD.status = 'pending' AND NEW.status = 'succeeded' BEGIN
  UPDATE credit_grants SET remaining = remaining - 1 WHERE id = NEW.grant_id;
END;
CREATE TRIGGER paid_order AFTER UPDATE OF status ON orders WHEN OLD.status = 'pending' AND NEW.status = 'paid' BEGIN
  INSERT INTO credit_grants(id,user_id,kind,amount,remaining,expires_at,order_id) VALUES
    ('order:' || NEW.id,NEW.user_id,CASE WHEN NEW.product = 'ad_free' THEN 'purchase' ELSE 'monthly' END,
     CASE WHEN NEW.product = 'ad_free' THEN 30 ELSE 200 END, CASE WHEN NEW.product = 'ad_free' THEN 30 ELSE 200 END,
     CASE WHEN NEW.product = 'ad_free' THEN NULL ELSE NEW.period_end END,NEW.id);
  UPDATE users SET first_subscribed_at = COALESCE(first_subscribed_at, NEW.paid_at) WHERE id = NEW.user_id AND NEW.product != 'ad_free';
  UPDATE subscriptions SET status = CASE WHEN cancel_at_period_end = 1 THEN 'cancelling' ELSE 'active' END,
    current_order_id = NEW.id, period_start = NEW.period_start, period_end = NEW.period_end
    WHERE user_id = NEW.user_id AND NEW.product != 'ad_free';
END;
CREATE TRIGGER refunded_order AFTER UPDATE OF status ON orders WHEN OLD.status = 'paid' AND NEW.status = 'refunded' BEGIN
  UPDATE ai_requests SET status = 'cancelled' WHERE grant_id = 'order:' || NEW.id AND status = 'pending';
  UPDATE credit_grants SET remaining = 0 WHERE order_id = NEW.id;
  UPDATE subscriptions SET status = 'ended', billing_cipher = NULL, period_end = NEW.refunded_at WHERE current_order_id = NEW.id;
END;

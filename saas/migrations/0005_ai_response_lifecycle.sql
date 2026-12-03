CREATE TABLE conversation_epochs (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL, epoch INTEGER NOT NULL,
  PRIMARY KEY(user_id,conversation_id)
);
CREATE TABLE ai_request_context (
  user_id TEXT NOT NULL, request_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL, epoch INTEGER NOT NULL,
  body_expires_at INTEGER NOT NULL, deleted_at INTEGER,
  PRIMARY KEY(user_id,request_id),
  FOREIGN KEY(user_id,request_id) REFERENCES ai_requests(user_id,id) ON DELETE CASCADE
);
CREATE INDEX ai_response_expiry ON ai_request_context(body_expires_at);
CREATE INDEX ai_conversation_requests ON ai_request_context(user_id,conversation_id);
-- Old recovery copies cannot reliably be mapped back to conversations.
-- Keep visible transcripts and debit/idempotency records, erase only recovery copies.
UPDATE ai_requests SET response=NULL;
UPDATE ai_requests SET status='cancelled' WHERE status='pending';
CREATE TRIGGER erase_conversation_insert AFTER INSERT ON records
WHEN NEW.kind LIKE 'conversation:%' AND NEW.data='[]' BEGIN
  INSERT INTO conversation_epochs VALUES(NEW.user_id,substr(NEW.kind,14),1)
    ON CONFLICT(user_id,conversation_id) DO UPDATE SET epoch=epoch+1;
  UPDATE ai_requests SET response=NULL,status=CASE WHEN status='pending' THEN 'cancelled' ELSE status END
    WHERE user_id=NEW.user_id AND (NOT EXISTS(SELECT 1 FROM ai_request_context c WHERE c.user_id=ai_requests.user_id AND c.request_id=ai_requests.id)
      OR EXISTS(SELECT 1 FROM ai_request_context c WHERE c.user_id=ai_requests.user_id AND c.request_id=ai_requests.id AND c.conversation_id=substr(NEW.kind,14)));
  UPDATE ai_request_context SET deleted_at=unixepoch() WHERE user_id=NEW.user_id AND conversation_id=substr(NEW.kind,14);
END;
CREATE TRIGGER erase_conversation_update AFTER UPDATE OF data ON records
WHEN NEW.kind LIKE 'conversation:%' AND NEW.data='[]' BEGIN
  INSERT INTO conversation_epochs VALUES(NEW.user_id,substr(NEW.kind,14),1)
    ON CONFLICT(user_id,conversation_id) DO UPDATE SET epoch=epoch+1;
  UPDATE ai_requests SET response=NULL,status=CASE WHEN status='pending' THEN 'cancelled' ELSE status END
    WHERE user_id=NEW.user_id AND (NOT EXISTS(SELECT 1 FROM ai_request_context c WHERE c.user_id=ai_requests.user_id AND c.request_id=ai_requests.id)
      OR EXISTS(SELECT 1 FROM ai_request_context c WHERE c.user_id=ai_requests.user_id AND c.request_id=ai_requests.id AND c.conversation_id=substr(NEW.kind,14)));
  UPDATE ai_request_context SET deleted_at=unixepoch() WHERE user_id=NEW.user_id AND conversation_id=substr(NEW.kind,14);
END;

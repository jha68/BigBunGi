-- Sum indexed UTF-8 sizes, not transcript bodies. Empty deletion markers
-- and the independent learning state do not consume conversation space.
CREATE INDEX conversation_body_bytes ON records(user_id,length(CAST(data AS BLOB)))
WHERE kind GLOB 'conversation:*' AND data<>'[]';

-- Check the resulting total in the write transaction. Existing accounts
-- over 8 MiB can still read, shrink or clear any of their conversations.
CREATE TRIGGER conversation_limit_insert AFTER INSERT ON records
WHEN NEW.kind GLOB 'conversation:*' AND NEW.data<>'[]' BEGIN
  SELECT RAISE(ABORT,'conversation_storage_limit')
  FROM records INDEXED BY conversation_body_bytes
  WHERE user_id=NEW.user_id AND kind GLOB 'conversation:*' AND data<>'[]'
  GROUP BY user_id HAVING SUM(length(CAST(data AS BLOB)))>8388608;
END;
CREATE TRIGGER conversation_limit_update AFTER UPDATE OF data ON records
WHEN NEW.kind GLOB 'conversation:*' AND NEW.data<>'[]'
  AND length(CAST(NEW.data AS BLOB))>length(CAST(OLD.data AS BLOB)) BEGIN
  SELECT RAISE(ABORT,'conversation_storage_limit')
  FROM records INDEXED BY conversation_body_bytes
  WHERE user_id=NEW.user_id AND kind GLOB 'conversation:*' AND data<>'[]'
  GROUP BY user_id HAVING SUM(length(CAST(data AS BLOB)))>8388608;
END;

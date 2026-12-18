-- AI processing is optional. Never infer permission from an existing session,
-- an account agreement, or a previous generation.
CREATE TABLE ai_transfer_consents (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('openai', 'workers-ai', 'gemini')),
  version TEXT NOT NULL,
  accepted_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider)
);

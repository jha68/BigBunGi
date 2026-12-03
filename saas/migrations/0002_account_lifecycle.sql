-- Keep oauth_states' original columns compatible with the running Worker
-- while this migration is applied before its replacement is published.
CREATE TABLE oauth_agreements (
  state_hash TEXT PRIMARY KEY,
  terms_version TEXT NOT NULL,
  privacy_version TEXT NOT NULL,
  accepted_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE account_agreements (
  user_id TEXT NOT NULL REFERENCES users(id),
  terms_version TEXT NOT NULL,
  privacy_version TEXT NOT NULL,
  accepted_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, terms_version, privacy_version)
);
-- Opaque IDs only; preserve the current deletion list before a backup restore.
CREATE TABLE deleted_accounts (user_id TEXT PRIMARY KEY, deleted_at INTEGER NOT NULL);

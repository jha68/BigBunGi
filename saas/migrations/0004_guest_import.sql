CREATE TABLE guest_imports (
  user_id TEXT NOT NULL REFERENCES users(id), id TEXT NOT NULL,
  fingerprint TEXT NOT NULL, revision INTEGER NOT NULL,
  applied INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,id)
);

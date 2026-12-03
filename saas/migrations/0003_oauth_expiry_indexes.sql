CREATE INDEX IF NOT EXISTS oauth_state_expiry ON oauth_states(expires_at);
CREATE INDEX IF NOT EXISTS oauth_agreement_expiry ON oauth_agreements(expires_at);

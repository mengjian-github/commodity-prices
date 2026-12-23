-- OAuth state/nonce storage for /api/auth/google/start → callback,
-- and the site event log that records the conversion funnel
-- (visit, tool use, result, …) in aggregate mode.
CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  redirect_to TEXT NOT NULL DEFAULT '/',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS site_event (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  page_path TEXT,
  sid TEXT,
  props_json TEXT,
  probe INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_site_event_name ON site_event(name, created_at);

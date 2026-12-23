-- The site's event log, as the plan's measurement section names it: the table
-- every browser report of POST /api/_site/events is persisted to before the
-- route acknowledges, and the one the Worker's own code writes purchase,
-- refund, paid_task, checkout_started and checkout_completed into (ids
-- "evs_" + 16 lowercase hex; never "evt_", which is the Studio session's).
-- site_event (0003) remains the aggregate funnel the older reader counted.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  page_path TEXT,
  sid TEXT,
  props_json TEXT,
  site_version_id TEXT,
  probe INTEGER NOT NULL DEFAULT 0,
  entrance INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_name ON shipsite_events(name, created_at);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_probe ON shipsite_events(probe, created_at);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_version ON shipsite_events(site_version_id);

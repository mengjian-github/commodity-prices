-- The first shipsite_events table on an existing database predates the
-- entrance column (0004's CREATE TABLE IF NOT EXISTS cannot alter it), so
-- every event insert that names entrance was refused. Add the missing column.
ALTER TABLE shipsite_events ADD COLUMN entrance INTEGER NOT NULL DEFAULT 0;

-- Commodity Prices: initial schema (backend-contract.md).
CREATE TABLE IF NOT EXISTS auth_sessions (id TEXT PRIMARY KEY, user_email TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_sessions_email ON auth_sessions(user_email);
CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, buyer_email TEXT NOT NULL, plan TEXT NOT NULL, status TEXT NOT NULL, stripe_session_id TEXT UNIQUE, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(buyer_email);
CREATE TABLE IF NOT EXISTS plans (buyer_email TEXT PRIMARY KEY, plan TEXT NOT NULL, status TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS saved_views (id TEXT PRIMARY KEY, buyer_email TEXT NOT NULL, label TEXT NOT NULL, view_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_views_email ON saved_views(buyer_email);

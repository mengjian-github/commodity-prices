-- Commodity Prices: payment columns and tables the pay routes use.
ALTER TABLE orders ADD COLUMN amount_usd REAL;
ALTER TABLE orders ADD COLUMN currency TEXT;
ALTER TABLE orders ADD COLUMN payment_intent_id TEXT;
ALTER TABLE orders ADD COLUMN subscription_id TEXT;
ALTER TABLE orders ADD COLUMN updated_at TEXT;
ALTER TABLE orders ADD COLUMN paid_at TEXT;
ALTER TABLE orders ADD COLUMN refunded_at TEXT;
ALTER TABLE orders ADD COLUMN canceled_at TEXT;

-- plans: one row per (buyer_email, plan); the old table's primary key was
-- buyer_email alone, which would let a buyer hold only one plan.
CREATE TABLE plans_v2 (buyer_email TEXT NOT NULL, plan TEXT NOT NULL, status TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (buyer_email, plan));
INSERT INTO plans_v2 (buyer_email, plan, status, updated_at) SELECT buyer_email, plan, status, updated_at FROM plans;
DROP TABLE plans;
ALTER TABLE plans_v2 RENAME TO plans;

CREATE TABLE IF NOT EXISTS ship_event (event_id TEXT PRIMARY KEY, event_type TEXT NOT NULL, provider_order_id TEXT, refund_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS usage_counters (user_key TEXT NOT NULL, metric TEXT NOT NULL, period_start TEXT, period_end TEXT, used INTEGER NOT NULL, limit_value INTEGER NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_key, metric));
CREATE TABLE IF NOT EXISTS checkout_session_events (session_id TEXT NOT NULL, event TEXT NOT NULL, order_id TEXT, payload_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ship_event_order ON ship_event(provider_order_id);
CREATE INDEX IF NOT EXISTS idx_orders_subscription ON orders(subscription_id);

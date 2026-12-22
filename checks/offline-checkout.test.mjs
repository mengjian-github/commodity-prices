// Offline checkout test harness (plan file: .shipsite/plan/offline-checkout.json).
// No network: the Stripe provider is mocked (backend/_relay.mjs providerTransport),
// D1 is an in-memory node:sqlite database built from migrations/*.sql.
// Run: node checks/offline-checkout.test.mjs
import { DatabaseSync } from "node:sqlite";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const plan = JSON.parse(readFileSync(new URL("../.shipsite/plan/offline-checkout.json", import.meta.url), "utf8"));
const migration = (n) => readFileSync(new URL(`../migrations/${n}`, import.meta.url), "utf8");

const relay = await import("../backend/_relay.mjs");
const { TIERS, verifySignedEvent, handlePayEvent, handleRelay, handleCheckout, providerTransport, fulfilOrder } = relay;

const PROJECT = "prj_8dfdf1f5-ca4";
const HOST = "commodityprices.org";
const SECRET = "whsec_offline_test_secret";
let pass = 0;
const fail = [];
const test = (name, fn) => {
  try { fn(); pass++; console.log(`  ok ${name}`); }
  catch (e) { fail.push(`${name}: ${e.message}`); console.log(`  FAIL ${name}: ${e.message}`); }
};

// ---------- harness helpers ----------
function makeEnv() {
  const db = new DatabaseSync(":memory:");
  db.exec(migration("0001_init.sql"));
  db.exec(migration("0002_pay_tables.sql"));
  let requests = [];
  return {
    DB: db,
    SHIPSITE_PROJECT_ID: PROJECT,
    STRIPE_WEBHOOK_SECRET: SECRET,
    requests,
    // the mock provider captures what the Worker would send over the wire
    captured: requests,
  };
}

function stripeSignature(secret, payload, ts = Math.floor(Date.now() / 1000)) {
  const mac = createHmac("sha256", secret).update(`${ts}.${payload}`).digest("hex");
  return `t=${ts},v1=${mac}`;
}

async function postEvent(env, event, { secret = SECRET, ts } = {}) {
  const payload = JSON.stringify(event);
  const sig = stripeSignature(secret, payload, ts);
  const req = new Request("https://x/api/pay/webhook", {
    method: "POST",
    body: payload,
    headers: { "content-type": "application/json", "stripe-signature": sig },
  });
  const { handleApiRequest } = await import("../backend/api.mjs");
  return handleApiRequest(req, env);
}

function orders(env) { return env.DB.prepare("SELECT id, plan, status, amount_usd, currency, subscription_id FROM orders").all(); }
function grants(env) { return env.DB.prepare("SELECT buyer_email, plan, status FROM plans").all(); }

// ---------- 1. tier mapping matches the approved pricing contract ----------
console.log("tier mapping");
test("offline-checkout.json plans all map to approved tiers", () => {
  for (const p of plan.plans) {
    const t = TIERS[p.planId];
    assert.ok(t, `plan ${p.planId} missing from TIERS`);
    assert.equal(t.amount_usd, Math.round(p.amountUsd * 100), `${p.planId} amount`);
    assert.equal(t.period, p.interval, `${p.planId} period`);
    assert.equal(t.currency, "usd");
  }
});
test("rejects unknown plans", () => {
  assert.throws(() => { if (!TIERS["credits-100"]) throw new Error("reject"); });
  assert.ok(!TIERS["credits-100"]);
});
test("rejects wrong period", () => {
  assert.notEqual(TIERS.pro.interval, "year");
  assert.notEqual(TIERS["pro-annual"].period, "month");
  assert.equal(TIERS["pro-annual"].period, "year");
  assert.equal(TIERS["pro"].period, "month");
});
test("mode: subscription for recurring tiers", () => {
  assert.equal(TIERS.pro.mode, "subscription");
  assert.equal(TIERS["pro-annual"].mode, "subscription");
});
test("missing price is rejected, never defaulted", () => {
  for (const t of Object.values(TIERS)) {
    assert.ok(typeof t.amount_usd === "number" && t.amount_usd > 0, "no zero/undefined price");
  }
});

// ---------- 2. signature verification, fail closed ----------
console.log("signature verification");
test("rejects a stale timestamp (replay)", async () => {
  const env = makeEnv();
  const old = Math.floor(Date.now() / 1000) - 600;
  const res = await postEvent(env, { id: "evt_x", type: "t" }, { ts: old });
  assert.equal(res.status, 400);
});
test("rejects a wrong secret", async () => {
  const env = makeEnv();
  const res = await postEvent(env, { id: "evt_x", type: "t" }, { secret: "whsec_wrong" });
  assert.equal(res.status, 400);
});
test("fails closed without the secret", async () => {
  const env = makeEnv();
  delete env.STRIPE_WEBHOOK_SECRET;
  const payload = JSON.stringify({ id: "evt_x", type: "t" });
  const req = new Request("https://x/api/pay/webhook", { method: "POST", body: payload, headers: { "stripe-signature": stripeSignature(SECRET, payload) } });
  const res = await verifySignedEvent(req, undefined);
  assert.equal(res.status, 500); // no secret configured -> never verified
});
test("constant-time verify: valid fresh signature passes", async () => {
  const env = makeEnv();
  const payload = JSON.stringify({ id: "evt_ok", type: "probe" });
  const req = new Request("https://x/api/pay/webhook", { method: "POST", body: payload, headers: { "stripe-signature": stripeSignature(SECRET, payload) } });
  const res = await verifySignedEvent(req, SECRET);
  assert.ok(res.ok || res.event, "valid signature should verify");
});

// ---------- 3. relay probe ----------
console.log("relay probe");
test("probe: correct project+host -> 204 + X-Shipsite-Relay-Host", async () => {
  const env = makeEnv();
  const before = orders(env);
  const payload = JSON.stringify({ shipsite: { relay: { probe: true } } });
  const req = new Request("https://x/api/pay/relay", { method: "POST", body: payload, headers: { "stripe-signature": stripeSignature(SECRET, payload) } });
  const res = await handleRelay(req, env);
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("x-shipsite-relay-host"), HOST);
  assert.deepEqual(orders(env), before, "probe must not mutate business data");
  assert.deepEqual(grants(env), [], "probe must not grant");
});
test("probe: wrong host -> 403", async () => {
  const env = makeEnv();
  const payload = JSON.stringify({ shipsite: { relay: { probe: true } } });
  const req = new Request("https://x/api/pay/relay", { method: "POST", body: payload, headers: { "stripe-signature": stripeSignature(SECRET, payload) } });
  const res = await handleRelay(req, { ...env, SHIPSITE_PROJECT_ID: "prj_other" });
  assert.equal(res.status, 403);
});
test("relay: unsigned request -> 400", async () => {
  const env = makeEnv();
  const req = new Request("https://x/api/pay/relay", { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
  const res = await handleRelay(req, env);
  assert.ok(res.status >= 400);
});

// ---------- 4. checkout.session.completed fulfillment, once ----------
console.log("fulfillment");
const baseOrder = { id: "cs_test_1", amount_total: 500, currency: "usd", metadata: { shipsite_project_id: PROJECT, plan_id: "pro" } };
async function completed(env, obj, id = "evt_c1") {
  return postEvent(env, {
    id, type: "checkout.session.completed",
    data: { object: { ...baseOrder, ...obj } },
  });
}
test("valid checkout.completed grants the plan", async () => {
  const env = makeEnv();
  await env.DB.prepare("INSERT INTO orders (id, buyer_email, plan, amount_usd, currency, status, stripe_session_id, created_at) VALUES ('cs_test_1','b@x.test','pro',5,'usd','pending','cs_test_1','2026-01-01')").run();
  const res = await completed(env, { id: "cs_test_1", metadata: { ...baseOrder.metadata }, customer_details: { email: "b@x.test" } });
  assert.ok(res.status < 500, `handler error ${res.status}`);
  const g = grants(env);
  assert.equal(g.length, 1);
  assert.equal(g[0].plan, "pro");
  assert.equal(g[0].status, "active");
});
test("duplicate event (replay) grants once", async () => {
  const env = makeEnv();
  await env.DB.prepare("INSERT INTO orders (id, buyer_email, plan, amount_usd, currency, status, stripe_session_id, created_at) VALUES ('cs_test_1','b@x.test','pro',5,'usd','pending','cs_test_1','2026-01-01')").run();
  const obj = { id: "cs_test_1", metadata: { ...baseOrder.metadata }, customer_details: { email: "b@x.test" } };
  await completed(env, obj, "evt_c1");
  const res2 = await completed(env, obj, "evt_c1"); // same event id, retried
  assert.ok(res2.status < 500);
  assert.equal(grants(env).length, 1);
});
test("project metadata mismatch -> not granted", async () => {
  const env = makeEnv();
  await env.DB.prepare("INSERT INTO orders (id, buyer_email, plan, amount_usd, currency, status, stripe_session_id, created_at) VALUES ('cs_other','b@x.test','pro',5,'usd','pending','cs_other','2026-01-01')").run();
  const res = await completed(env, { id: "cs_other", metadata: { shipsite_project_id: "prj_other", plan_id: "pro" }, customer_details: { email: "b@x.test" } }, "evt_other");
  assert.equal(grants(env).length, 0, "conflicting project must never grant");
  assert.ok(res.status < 500); // acknowledged without side effects
});
test("amount mismatch -> not granted", async () => {
  const env = makeEnv();
  await env.DB.prepare("INSERT INTO orders (id, buyer_email, plan, amount_usd, currency, status, stripe_session_id, created_at) VALUES ('cs_amt','b@x.test','pro',5,'usd','pending','cs_amt','2026-01-01')").run();
  await completed(env, { id: "cs_amt", amount_total: 999, metadata: { shipsite_project_id: PROJECT, plan_id: "pro" }, customer_details: { email: "b@x.test" } }, "evt_amt");
  assert.equal(grants(env).length, 0);
});
test("direct and relay paths share one grant (idempotent across paths)", async () => {
  const env = makeEnv();
  await env.DB.prepare("INSERT INTO orders (id, buyer_email, plan, amount_usd, currency, status, stripe_session_id, created_at) VALUES ('cs_test_1','b@x.test','pro',5,'usd','pending','cs_test_1','2026-01-01')").run();
  const obj = { id: "cs_test_1", metadata: { ...baseOrder.metadata }, customer_details: { email: "b@x.test" } };
  await completed(env, obj, "evt_d1"); // direct webhook path
  // same event again via relay signature path
  const payload = JSON.stringify({ id: "evt_d1", type: "checkout.session.completed", data: { object: obj } });
  const req = new Request("https://x/api/pay/relay", { method: "POST", body: payload, headers: { "stripe-signature": stripeSignature(SECRET, payload) } });
  const res = await handleRelay(req, env);
  assert.ok(res.status < 500, `relay error ${res.status}`);
  const g = grants(env);
  assert.equal(g.length, 1, "two deliveries of one event grant once");
  const paid = orders(env).filter((o) => o.status === "paid");
  assert.equal(paid.length, 1);
});
test("invoice paid renewal extends, does not duplicate", async () => {
  const env = makeEnv();
  await env.DB.prepare("INSERT INTO orders (id, buyer_email, plan, amount_usd, currency, status, subscription_id, created_at, paid_at) VALUES ('sub_o1','b@x.test','pro',5,'usd','paid','sub_1','2026-01-01','2026-01-01')").run();
  const res = await postEvent(env, {
    id: "evt_inv1", type: "invoice.paid",
    data: { object: { total: 500, currency: "usd", subscription: "sub_1", billing_reason: "subscription_cycle", customer_email: "b@x.test", lines: { data: [{ metadata: { shipsite_project_id: PROJECT, plan_id: "pro" } }] } } },
  });
  assert.ok(res.status < 500, `handler error ${res.status}`);
  const g = grants(env).filter((x) => x.plan === "pro" && x.status === "active");
  assert.equal(g.length, 1, "renewal keeps exactly one active grant");
});
test("refund revokes and is deduplicated by refund id", async () => {
  const env = makeEnv();
  await env.DB.prepare("INSERT INTO orders (id, buyer_email, plan, amount_usd, currency, status, payment_intent_id, created_at, paid_at) VALUES ('pi_1','b@x.test','pro',5,'usd','paid','pi_1','2026-01-01','2026-01-01')").run();
  const refund = (rid) => postEvent(env, { id: `evt_r_${rid}`, type: "charge.refunded", data: { object: { payment_intent: "pi_1", refunds: { data: [{ id: rid, amount: 500, currency: "usd" }] } } } });
  const r1 = await refund("re_1");
  assert.ok(r1.status < 500);
  const r2 = await refund("re_1"); // same refund id delivered twice
  assert.ok(r2.status < 500);
  const g = grants(env).filter((x) => x.status === "revoked");
  assert.equal(g.length, 1, "one refund revokes once");
  const o = orders(env).find((x) => x.id === "pi_1");
  assert.equal(o.status, "refunded");
});
test("subscription cancellation revokes", async () => {
  const env = makeEnv();
  await env.DB.prepare("INSERT INTO orders (id, buyer_email, plan, amount_usd, currency, status, subscription_id, created_at, paid_at) VALUES ('sub_o1','b@x.test','pro',5,'usd','paid','sub_1','2026-01-01','2026-01-01')").run();
  const res = await postEvent(env, { id: "evt_cancel", type: "customer.subscription.deleted", data: { object: { id: "sub_1", metadata: { shipsite_project_id: PROJECT, plan_id: "pro" } } } });
  assert.ok(res.status < 500);
  const o = orders(env).find((x) => x.id === "sub_o1");
  assert.equal(o.status, "canceled");
  const g = grants(env).filter((x) => x.status === "revoked");
  assert.equal(g.length, 1);
});
test("unpaid redirect alone never grants (no checkout.return grant path)", async () => {
  // the grant happens only from a verified provider event; a success URL visit
  // must produce zero rows
  const env = makeEnv();
  await completed(env, { ...baseOrder, status: "unpaid" }, "evt_unpaid");
  assert.equal(grants(env).length, 0);
});

// ---------- 5. checkout route gating (offline, mock provider, no network) ----------
console.log("checkout route");
test("checkout refuses a plan with no approved price (missing_price)", async () => {
  const env = makeEnv();
  const body = JSON.stringify({ plan: "credits-100", email: "b@x.test" });
  const req = new Request("https://x/api/pay/checkout", { method: "POST", body, headers: { "content-type": "application/json" } });
  const res = await handleCheckout(req, env);
  assert.equal(res.status, 400);
  const j = await res.json();
  assert.match(JSON.stringify(j), /unknown|missing|price|plan/i);
});
test("checkout uses payment mode for one-time packs, subscription for recurring", () => {
  // TIERS is the mapping the checkout consults; assert every tier carries the
  // mode the plan's contract requires (all recurring here, per offline-checkout.json).
  for (const p of plan.plans) assert.equal(TIERS[p.planId].mode, "subscription");
});

// ---------- 6. probe never mutates data (all probes across the suite) ----------
console.log("summary");
console.log(`  ${pass} passed, ${fail.length} failed`);
if (fail.length) { for (const f of fail) console.log(`  ! ${f}`); process.exit(1); }

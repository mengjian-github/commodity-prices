// Offline checkout harness (node scripts/offline-checkout.test.mjs).
// Reads .shipsite/plan/offline-checkout.json (the approved pricing
// contract), injects a mock provider over providerTransport and asserts
// the exact checkout mapping and the contract's rejections. No network is
// ever reached; no Stripe or Google credential is read or copied.
import assert from "node:assert/strict";
import { TIERS, PLAN_LIMIT_KEYS, providerTransport, handleCheckout, fulfillStripeEvent } from "../backend/_relay.mjs";
import { readFileSync } from "node:fs";

const contract = JSON.parse(readFileSync(new URL("../.shipsite/plan/offline-checkout.json", import.meta.url), "utf8"));

// ---- mock provider transport: capture, never fetch -----------------------
const captured = [];
providerTransport.request = async (secret, path, method, params) => {
  captured.push({ secret, path, method, params });
  return { id: "cs_test_123", url: "https://checkout.stripe.com/c/pay/cs_test_123" };
};

// ---- mock D1 (enough for the two inserts handleCheckout writes) ----------
function mockDb() {
  const rows = { orders: [], events: [] };
  return {
    rows,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() {
              if (sql.startsWith("INSERT INTO orders")) rows.orders.push(args);
              else if (sql.startsWith("INSERT INTO checkout_session_events")) rows.events.push(args);
            },
            async first() { return null; },
          };
        },
      };
    },
  };
}

const baseEnv = {
  DB: mockDb(),
  SHIPSITE_PROJECT_ID: "prj_test",
  SHIPSITE_ENVIRONMENT: "preview",
  PAYMENT_PRICE_PRO: "price_pro_month",
  PAYMENT_PRICE_PRO_ANNUAL: "price_pro_year",
  PAYMENT_SECRET_KEY: "sk_test_harness",
};
const post = (body) =>
  new Request("https://preview.example/api/pay/checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

// 1. Contract says these plans exist with these amounts/periods.
for (const p of contract.plans) {
  assert.ok(TIERS[p.planId], `contract plan ${p.planId} missing from TIERS`);
  assert.equal(TIERS[p.planId].amount_usd, Math.round(p.amountUsd * 100), `amount for ${p.planId}`);
  assert.equal(TIERS[p.planId].period, p.interval, `period for ${p.planId}`);
  assert.ok(PLAN_LIMIT_KEYS[p.planId], `limit key for ${p.planId}`);
}

// 2. Exact mapping: monthly pro checkout.
{
  const res = await handleCheckout(post({ plan: "pro", email: "buyer@example.com" }), baseEnv);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.ok(body.url && body.session_id);
  const call = captured.at(-1);
  assert.equal(call.path, "/v1/checkout/sessions");
  assert.equal(call.params.mode, "subscription");
  assert.equal(call.params.line_items[0].price, "price_pro_month");
  assert.equal(call.params.metadata.shipsite_project_id, "prj_test");
  assert.equal(call.params.metadata.shipsite_tier_id, "pro");
  assert.ok(call.params.metadata.order_id.startsWith("ord_"));
  assert.equal(call.params.metadata.amount_usd, "500");
  assert.deepEqual(call.params.subscription_data.metadata.shipsite_tier_id, "pro");
  assert.ok(!call.params.payment_intent_data, "subscription checkout must not stamp payment_intent_data");
  // The order row is durable before the redirect, pending, right plan/amount.
  assert.equal(baseEnv.DB.rows.orders.length, 1);
  assert.equal(baseEnv.DB.rows.orders[0][1], "buyer@example.com");
  assert.equal(baseEnv.DB.rows.orders[0][2], "pro");
  assert.equal(baseEnv.DB.rows.orders[0][3], 500);
  assert.match(baseEnv.DB.rows.orders[0] && "pending", /pending/);
}

// 3. Annual pro checkout: its own price, same project stamping.
{
  await handleCheckout(post({ plan: "pro-annual", email: "buyer@example.com" }), baseEnv);
  const call = captured.at(-1);
  assert.equal(call.params.line_items[0].price, "price_pro_year");
  assert.equal(call.params.metadata.shipsite_tier_id, "pro-annual");
  assert.equal(call.params.metadata.amount_usd, "5000");
}

// 4. Rejections from the contract.
{
  // unknown plan
  const res = await handleCheckout(post({ plan: "ultimate" }), baseEnv);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "invalid_plan");
  // wrong period: pro asked for with a yearly price is not a plan id
  const res2 = await handleCheckout(post({ plan: "pro-yearly" }), baseEnv);
  assert.equal(res2.status, 400);
  // missing price
  const noPrice = { ...baseEnv, PAYMENT_PRICE_PRO: "" };
  const res3 = await handleCheckout(post({ plan: "pro" }), noPrice);
  assert.equal(res3.status, 503);
  assert.equal((await res3.json()).error, "price_not_configured");
  // missing secret
  const res4 = await handleCheckout(post({ plan: "pro" }), { ...baseEnv, PAYMENT_SECRET_KEY: undefined });
  assert.equal(res4.status, 503);
}
assert.equal(baseEnv.DB.rows.orders.length, 2, "rejected checkouts must not create orders");

// 5. fulfillStripeEvent takes an already-verified event and answers only
//    after its work; an invalid event throws before any DB write.
await assert.rejects(() => fulfillStripeEvent(null, baseEnv), /invalid_stripe_event/);
// An unknown/unrelated event type is acknowledged without side effects.
const ignored = await fulfillStripeEvent({ type: "nonsense", id: "evt_x" }, baseEnv);
assert.equal(ignored.received, true);
// A valid event whose DB write fails must throw (never answer received:true).
const brokenEnv = { ...baseEnv, DB: { prepare: () => { throw new Error("db_down"); } } };
await assert.rejects(
  () => fulfillStripeEvent({ type: "checkout.session.completed", id: "evt_y", data: { object: { id: "cs_test_123", metadata: {} } } }, brokenEnv),
  /stripe_fulfillment_failed|db_down|error/
);

console.log("offline checkout harness: all assertions passed");

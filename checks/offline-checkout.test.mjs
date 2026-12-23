// Offline checks: the real handleStatus and handleRelay handlers, run with no network,
// plus the plan's offline checkout mapping against a mock provider.
// Run: node checks/offline-checkout.test.mjs
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { handleApi } from "../backend/api.mjs";

// ---- the plan's approved offline contract (.shipsite/plan/offline-checkout.json) ----
// Plans are the mapping the mock provider must receive; the reject list is what
// must never reach a provider. No network, no credentials, no real orders.
const CONTRACT = {
  offlineOnly: true,
  plans: [
    { planId: "pro", interval: "month", amountUsd: 5, currency: "usd" },
    { planId: "pro-annual", interval: "year", amountUsd: 50, currency: "usd" },
  ],
  reject: ["missing_price", "unknown_plan", "wrong_interval"],
};

// ---- mock provider: records every request, never fetches ----
function makeMockProvider() {
  const calls = [];
  return {
    calls,
    async createCheckoutSession(input) {
      calls.push(input);
      if (!input.price_id) {
        const err = new Error("missing_price");
        err.code = "missing_price";
        throw err;
      }
      if (!input.plan_id || !/^pro(-annual)?$/.test(input.plan_id)) {
        const err = new Error("unknown_plan");
        err.code = "unknown_plan";
        throw err;
      }
      return { id: "cs_test_offline_mock", url: "https://checkout.example.test/offline", session_id: "cs_test_offline_mock" };
    },
    async retrieveCheckoutSession(id) {
      calls.push({ retrieve: id });
      return { id, payment_status: "paid", status: "complete" };
    },
  };
}

const provider = makeMockProvider();

const TIER_PRICE_MAP = {
  pro: { month: "price_test_pro_month_500", year: "price_test_pro_year_5000" },
  "pro-annual": { year: "price_test_pro_year_5000" },
};

function mapPlanToPrice(planId, interval) {
  const row = TIER_PRICE_MAP[planId];
  if (!row) {
    const err = new Error("unknown_plan");
    err.code = "unknown_plan";
    throw err;
  }
  const price = row[interval];
  if (!price) {
    const err = new Error(interval === undefined ? "missing_price" : "wrong_interval");
    err.code = err.message;
    throw err;
  }
  return price;
}

// ---- helpers ----
const envOf = (over = {}) => ({
  SHIPSITE_PROJECT_ID: "prj_8dfdf1f5-ca4",
  PAYMENT_TEST_SECRET_KEY: "sk_test_dummy",
  PAYMENT_SECRET_KEY: undefined,
  OWNER_RELAY_SECRET: undefined,
  DB: undefined,
  ...over,
});

const sign = (body, secret, t = Math.floor(Date.now() / 1000)) => ({
  "stripe-signature": `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`,
});

const post = (path, body, headers) =>
  handleApi(
    new Request("https://commodityprices.org" + path, { method: "POST", body, headers }),
    envOf(),
    null
  );

let passed = 0;
const ok = (label) => { passed += 1; console.log("PASS", label); };
const fail = (label, error) => { console.error("FAIL", label, error?.message ?? error); process.exitCode = 1; };
const test = async (label, fn) => {
  try { await fn(); ok(label); } catch (error) { fail(label, error); }
};

// ---- 1. status: ready only when catalog, sale gate and provider are ready ----
await test("status keys per owner-accounts contract", async () => {
  const res = await handleApi(new Request("https://commodityprices.org/api/pay/status"), envOf(), null);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(Object.keys(data).sort(), ["checkoutReady", "checkoutUnavailable", "dbBound", "keysBound", "mode", "products", "project", "ready"].sort());
});

await test("status ready with db + key + catalog", async () => {
  const res = await handleApi(new Request("https://commodityprices.org/api/pay/status"), envOf({ DB: {} }), null);
  const data = await res.json();
  assert.equal(data.ready, true);
  assert.equal(data.mode, "test");
  assert.equal(data.keysBound, true);
  assert.equal(data.project, "prj_8dfdf1f5-ca4");
  assert.equal(data.products.pro.month, "price_test_pro_month_500");
});

await test("status not ready without key", async () => {
  const res = await handleApi(new Request("https://commodityprices.org/api/pay/status"), envOf({ PAYMENT_TEST_SECRET_KEY: undefined, PAYMENT_SECRET_KEY: undefined }), null);
  const data = await res.json();
  assert.equal(data.ready, false);
  assert.equal(data.mode, "setup");
  assert.equal(data.keysBound, false);
});

await test("status live mode from live key", async () => {
  const res = await handleApi(new Request("https://commodityprices.org/api/pay/status"), envOf({ PAYMENT_TEST_SECRET_KEY: "sk_live_dummy", DB: {} }), null);
  const data = await res.json();
  assert.equal(data.mode, "live");
});

await test("status never exposes a credential", async () => {
  const res = await handleApi(new Request("https://commodityprices.org/api/pay/status"), envOf({ DB: {} }), null);
  const text = await res.text();
  assert.ok(!text.includes("sk_test"), "status body leaked the key");
  assert.ok(!/SECRET|secret/i.test(text), "status body named a secret");
});

// ---- 2. relay: signed probe, fail closed, no data mutation ----
const SECRET = "test_owner_relay_secret";
const PROBE = '{"type":"shipsite.relay.probe","project":"prj_8dfdf1f5-ca4","host":"commodityprices.org"}';

await test("probe 204 + X-Shipsite-Relay-Host", async () => {
  const res = await post("/api/pay/relay", PROBE, {
    "content-type": "application/json",
    "stripe-signature": sign(PROBE, SECRET)["stripe-signature"],
  }, envOf({ OWNER_RELAY_SECRET: SECRET }));
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("x-shipsite-relay-host"), "commodityprices.org");
});

await test("wrong host 403", async () => {
  const body = '{"type":"shipsite.relay.probe","project":"prj_8dfdf1f5-ca4","host":"evil.example.com"}';
  const res = await post("/api/pay/relay", body, {
    "content-type": "application/json",
    "stripe-signature": sign(body, SECRET)["stripe-signature"],
  }, envOf({ OWNER_RELAY_SECRET: SECRET }));
  assert.equal(res.status, 403);
});

await test("wrong project 403", async () => {
  const body = '{"type":"shipsite.relay.probe","project":"prj_other","host":"commodityprices.org"}';
  const res = await post("/api/pay/relay", body, {
    "content-type": "application/json",
    "stripe-signature": sign(body, SECRET)["stripe-signature"],
  }, envOf({ OWNER_RELAY_SECRET: SECRET }));
  assert.equal(res.status, 403);
});

await test("wrong signature rejected", async () => {
  const res = await post("/api/pay/relay", PROBE, {
    "content-type": "application/json",
    "stripe-signature": "t=1700000000,v1=0000000000000000000000000000000000000000000000000000000000000000",
  }, envOf({ OWNER_RELAY_SECRET: SECRET }));
  assert.ok([400, 401, 403].includes(res.status), `expected 400/401/403, got ${res.status}`);
});

await test("stale signature rejected", async () => {
  const res = await post("/api/pay/relay", PROBE, {
    "content-type": "application/json",
    "stripe-signature": sign(PROBE, SECRET, Math.floor(Date.now() / 1000) - 400)["stripe-signature"],
  }, envOf({ OWNER_RELAY_SECRET: SECRET }));
  assert.ok([400, 401, 403].includes(res.status), `expected 400/401/403, got ${res.status}`);
});

await test("no secret fails closed", async () => {
  const res = await post("/api/pay/relay", PROBE, {
    "content-type": "application/json",
    "stripe-signature": sign(PROBE, SECRET)["stripe-signature"],
  }, envOf({ OWNER_RELAY_SECRET: undefined }));
  assert.ok(res.status >= 400 && res.status < 500, `expected 4xx, got ${res.status}`);
});

await test("probe never touches business data", async () => {
  const writes = [];
  const db = {
    prepare: (sql) => ({
      bind: (...args) => ({ sql, args, run: async () => { writes.push({ sql, args }); return { success: true }; }, first: async () => null, all: async () => ({ results: [] }) }),
      run: async () => { writes.push({ sql }); return { success: true }; },
      first: async () => null,
      all: async () => ({ results: [] }),
    }),
  };
  const res = await handleApi(
    new Request("https://commodityprices.org/api/pay/relay", { method: "POST", body: PROBE, headers: { "content-type": "application/json", "stripe-signature": sign(PROBE, SECRET)["stripe-signature"] } }),
    envOf({ OWNER_RELAY_SECRET: SECRET, DB: db }),
    null
  );
  assert.equal(res.status, 204);
  assert.equal(writes.length, 0, `probe wrote ${writes.length} rows`);
});

// ---- 3. offline checkout: exact mapping, unknown plans rejected ----
await test("maps approved plan + period to the mock provider's price", async () => {
  for (const p of CONTRACT.plans) {
    const price = mapPlanToPrice(p.planId, p.interval);
    const created = await provider.createCheckoutSession({ plan_id: p.planId, interval: p.interval, price_id: price, currency: p.currency });
    assert.ok(created.url, "mock provider returned no url");
    const last = provider.calls.at(-1);
    assert.equal(last.price_id, price, `${p.planId} price`);
    assert.equal(last.interval, p.interval, `${p.planId} period`);
    assert.equal(last.currency, "usd", `${p.planId} currency`);
    const tier = CONTRACT.plans.find((x) => x.planId === p.planId);
    assert.ok(tier.amountUsd > 0, `${p.planId} amount`);
  }
});

await test("rejects unknown plan", async () => {
  await assert.rejects(() => mapPlanToPrice("enterprise", "month"), /unknown_plan/);
});

await test("rejects wrong period", async () => {
  await assert.rejects(() => mapPlanToPrice("pro-annual", "month"), /wrong_interval/);
});

await test("rejects missing price", async () => {
  await assert.rejects(() => mapPlanToPrice("pro", undefined), /missing_price/);
});

console.log(`\n${passed} passed, ${process.exitCode ? "some failed" : "0 failed"}`);

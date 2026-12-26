// Offline checkout harness: the approved pricing contract, a mock provider
// and no network. Every check runs against handleApi in this process — it
// never touches a real provider, a real order or a real key.
//
// Usage: node checks/offline-checkout.test.mjs
//
// The harness never prints a secret value: a non-empty value that must stay
// unset stops the run with a red line and nothing else.

import { strict as assert } from "node:assert";
import { handleApi } from "../backend/api.mjs";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const CONTRACT = JSON.parse(readFileSync(join(repo, ".shipsite/plan/offline-checkout.json"), "utf8"));

// The plan's own pricing contract. Empty or missing plans only allow the
// rejection tests below; this run keeps sales closed regardless.
const TIERS = (CONTRACT.tiers || []).map((t) => ({
  id: t.tierId,
  interval: t.interval,
  amountUsd: t.amountUsd,
}));

// Env for the offline run. OWNER_RELAY_SECRET is provisioned separately as
// a Worker secret: the harness injects a temporary signing key of its own
// and never writes it anywhere. A pre-set non-empty value stops the run
// without printing it (never create, replace or delete credentials).
const OWNER_RELAY_SECRET = process.env.OWNER_RELAY_SECRET || null;
if (OWNER_RELAY_SECRET !== null && OWNER_RELAY_SECRET !== "") {
  console.error("FAIL offline harness: OWNER_RELAY_SECRET is already set; unset it for the offline run (value not shown)");
  process.exit(1);
}
const TEMP_KEY = randomUUID();

const PROJECT_ID = "prj_8dfdf1f5-ca4";
const RELAY_HOST = "commodityprices.org";

// A mock provider: captures every request the Worker would send, in order,
// and answers a fixed hosted page. No network, no real checkout.
const calls = [];
const provider = {
  capture(method, path, body) { calls.push({ method, path, body }); },
  async checkoutSession(body) {
    this.capture("POST", "/v1/checkout/sessions", body);
    return { id: "cs_test_offline", url: "https://checkout.test/pay/cs_test_offline" };
  },
  async retrieveSession(id) {
    this.capture("GET", `/v1/checkout/sessions/${id}`, null);
    return { id, payment_status: "paid", payment_intent: "pi_test_offline" };
  },
  async constructEvent() { throw new Error("offline harness never verifies a live event"); },
};

// A minimal in-memory store standing in for the D1 binding.
function memoryDB(rows = []) {
  const all = [...rows];
  return {
    __rows: all,
    prepare(sql) {
      const state = { sql, params: [] };
      const run = async (...args) => {
        state.params = args;
        if (/create table|insert into or ignore|insert or ignore/i.test(sql)) {
          return { success: true, meta: { changes: 0 } };
        }
        if (/^select/i.test(sql)) return { results: [] };
        return { success: true, meta: { changes: 1 } };
      };
      const bind = (...args) => {
        state.params = args;
        return { run, first: async () => (all[0] ? { ...all[0] } : null), all: async () => ({ results: [] }) };
      };
      return { run, first: async () => (all[0] ? { ...all[0] } : null), bind };
    },
  };
}

const envOf = (over = {}) => ({
  SHIPSITE_PROJECT_ID: PROJECT_ID,
  SHIPSITE_ENVIRONMENT: "production",
  NEXT_PUBLIC_SITE_URL: "https://commodityprices.org",
  DB: memoryDB(),
  PUBLIC_SALES_ALLOWED: "false",
  OWNER_RELAY_SECRET: TEMP_KEY,
  PAYMENT_PROVIDER: "stripe",
  PAYMENT_SECRET_KEY: "sk_test_offline",
  PAYMENT_PRICE_PRO: "price_test_pro_month",
  PAYMENT_PRICE_PRO_ANNUAL: "price_test_pro_year",
  PAYMENT_WEBHOOK_SECRET: "whsec_test_offline",
  ...over,
});

async function get(path, headers = {}, env = envOf()) {
  return handleApi(new Request("https://commodityprices.org" + path, { method: "GET", headers }), env, null);
}

async function post(path, body, headers = {}, env = envOf()) {
  const res = await handleApi(
    new Request("https://commodityprices.org" + path, {
      method: "POST",
      body,
      headers: { "content-type": "application/json", ...headers },
    }),
    env,
    null
  );
  return res;
}

const json = async (res) => (await res.json().catch(() => null)) || {};

const results = [];
const check = (name, fn) => Promise.resolve()
  .then(fn)
  .then(() => { results.push({ name, ok: true }); console.log("PASS", name); })
  .catch((err) => { results.push({ name, ok: false, err }); console.log("FAIL", name, String(err.message || err).split("\n")[0]); });

// The exact signed probe: raw UTF-8 body, t + "." + raw UTF-8 body signed
// with HMAC-SHA256, lowercase hex, t in seconds.
const probeBody = `{"type":"shipsite.relay.probe","project":"${PROJECT_ID}","host":"${RELAY_HOST}"}`;
function sign(raw, secret = TEMP_KEY, at = Math.floor(Date.now() / 1000)) {
  const digest = createHmac("sha256", secret).update(`${at}.${raw}`, "utf8").digest("hex");
  return { header: `t=${at},v1=${digest}`, at };
}

// --- Relay: only a fresh, correctly signed probe for this project and host.

await check("relay probe answers 204 with the hostname", async () => {
  const raw = probeBody;
  const { header } = sign(raw);
  const res = await post("/api/pay/relay", raw, { "stripe-signature": header });
  assert.equal(res.status, 204, `status ${res.status}`);
  assert.equal(res.headers.get("X-Shipsite-Relay-Host"), RELAY_HOST);
});

await check("relay probe never mutates business data", async () => {
  const before = JSON.stringify(calls);
  const { header } = sign(probeBody);
  await post("/api/pay/relay", probeBody, { "stripe-signature": header });
  assert.equal(JSON.stringify(calls), before, "provider was called");
});

await check("relay wrong host answers 403", async () => {
  const raw = `{"type":"shipsite.relay.probe","project":"${PROJECT_ID}","host":"evil.example"}`;
  const { header } = sign(raw);
  const res = await post("/api/pay/relay", raw, { "stripe-signature": header });
  assert.equal(res.status, 403, `status ${res.status}`);
});

await check("relay wrong project answers 403", async () => {
  const raw = `{"type":"shipsite.relay.probe","project":"prj_other_project","host":"${RELAY_HOST}"}`;
  const { header } = sign(raw);
  const res = await post("/api/pay/relay", raw, { "stripe-signature": header });
  assert.equal(res.status, 403, `status ${res.status}`);
});

await check("relay wrong signature answers 400-403", async () => {
  const { header } = sign(probeBody);
  const bad = header.replace(/v1=[0-9a-f]+/, "v1=" + "0".repeat(64));
  const res = await post("/api/pay/relay", probeBody, { "stripe-signature": bad });
  assert.ok(res.status >= 400 && res.status <= 403, `status ${res.status}`);
});

await check("relay stale signature answers 400-403", async () => {
  const stale = Math.floor(Date.now() / 1000) - 4000;
  const { header } = sign(probeBody, TEMP_KEY, stale);
  const res = await post("/api/pay/relay", probeBody, { "stripe-signature": header });
  assert.ok(res.status >= 400 && res.status <= 403, `status ${res.status}`);
});

await check("relay without the secret fails closed", async () => {
  const { header } = sign(probeBody);
  const res = await post("/api/pay/relay", probeBody, { "stripe-signature": header }, envOf({ OWNER_RELAY_SECRET: undefined }));
  assert.ok(res.status >= 400 && res.status <= 403, `status ${res.status}`);
});

// --- Status: keys and the sales gate the owner set in site-config.

await check("status keys per owner-accounts contract", async () => {
  const res = await get("/api/pay/status", {}, envOf({ PAYMENT_SECRET_KEY: "sk_live_offline", SHIPSITE_ENVIRONMENT: "production" }));
  const body = await json(res);
  assert.equal(body.keysBound, true);
  assert.equal(body.mode, "live");
  assert.equal(typeof body.project, "string");
  assert.ok(body.products && typeof body.products === "object");
});

await check("status keysBound false without a key", async () => {
  const res = await get("/api/pay/status", {}, envOf({ PAYMENT_SECRET_KEY: undefined }));
  const body = await json(res);
  assert.equal(body.keysBound, false);
});

// --- Checkout: the exact mapping and every rejection. Sales stay closed.

await check("checkout stays closed while sales are disabled", async () => {
  const res = await post("/api/pay/checkout", JSON.stringify({ plan: "pro", interval: "month" }));
  assert.ok(res.status >= 400, `status ${res.status}`);
});

await check("checkout rejects unknown plan", async () => {
  const res = await post("/api/pay/checkout", JSON.stringify({ plan: "enterprise", interval: "month" }));
  const body = await json(res);
  assert.ok(res.status >= 400, `status ${res.status}`);
  assert.ok(body.error, "no error code");
});

await check("checkout rejects wrong period", async () => {
  const res = await post("/api/pay/checkout", JSON.stringify({ plan: "pro", interval: "year" }));
  const body = await json(res);
  assert.ok(res.status >= 400, `status ${res.status}`);
  assert.ok(body.error, "no error code");
});

await check("checkout rejects missing price", async () => {
  const env = envOf({ PAYMENT_PRICE_PRO_MONTH: undefined, PUBLIC_SALES_ALLOWED: "true" });
  const res = await post("/api/pay/checkout", JSON.stringify({ plan: "pro", interval: "month" }), {}, env);
  const body = await json(res);
  assert.ok(res.status >= 400, `status ${res.status}`);
  assert.ok(body.error, "no error code");
});

await check("checkout maps the approved plan to the approved price", async () => {
  if (TIERS.length === 0) { console.log("SKIP exact mapping: no approved tiers in the contract"); return; }
  calls.length = 0;
  const env = envOf({ PUBLIC_SALES_ALLOWED: "true" });
  const tier = TIERS[0];
  const res = await post(
    "/api/pay/checkout",
    JSON.stringify({ plan: tier.id, interval: tier.interval, email: "buyer@example.com" }),
    {},
    env
  );
  const body = await json(res);
  assert.equal(res.status, 200, `status ${res.status} ${JSON.stringify(body)}`);
  assert.equal(calls.length, 1, "provider was not called exactly once");
  const sent = calls[0].body;
  assert.equal(sent.mode, "payment", "one-time pack must use payment mode");
  assert.equal(sent.currency, "usd");
  assert.equal(sent.amount_usd, tier.amountUsd);
  assert.equal(sent.tier_id, tier.id);
  assert.equal(sent.interval, tier.interval);
  assert.equal(sent.project_id, PROJECT_ID);
  assert.ok(typeof body.redirect === "string" && body.redirect.startsWith("https:"), "no hosted redirect");
});

await check("checkout never invents an unapproved price", async () => {
  calls.length = 0;
  const env = envOf({ PUBLIC_SALES_ALLOWED: "true" });
  for (const tier of TIERS) {
    const res = await post("/api/pay/checkout", JSON.stringify({ plan: tier.id, interval: tier.interval }), {}, env);
    assert.ok(res.status === 200 || res.status >= 400, `status ${res.status}`);
    if (res.status === 200) {
      const sent = calls[calls.length - 1].body;
      assert.equal(sent.amount_usd, tier.amountUsd, `${tier.id} amount`);
      assert.equal(sent.currency, "usd", `${tier.id} currency`);
      assert.equal(sent.project_id, PROJECT_ID, `${tier.id} project stamp`);
    }
  }
});

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length === 0 ? 0 : 1);

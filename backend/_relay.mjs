const nowISO = () => new Date().toISOString();

// The relay path serves this host (the owner's domain). A host mismatch on a
// probe answers 403 before anything else runs.
// The relay answers only this site's own host. It is derived from the one
// declared production origin (NEXT_PUBLIC_SITE_URL), verified to be this
// site's exact HTTPS origin — never from a request header or the probe.
function relayHost(env) {
  try {
    const url = new URL(env && env.NEXT_PUBLIC_SITE_URL ? env.NEXT_PUBLIC_SITE_URL : "");
    return url.protocol === "https:" ? url.hostname : "";
  } catch {
    return "";
  }
}

// One shared JSON response, defined here as in api.mjs and _auth.mjs, so a
// path built here never fails on a missing helper.
const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

// Approved pricing contract (content/pricing.json, the pricing.md offer
// table): the only tier is Pro — $5 a month or $50 a year, both recurring.
// A plan that is not in this table is not a plan of this project: it never
// creates an order, never charges and never fulfils. There is no one-time
// pack in the approved contract, so no payment-mode tier exists yet; the
// mapping below keeps that rule (one-time packs take "payment", recurring
// takes "subscription") so a pack added to the contract slots in correctly.
export const TIERS = {
  pro: { mode: "subscription", amount_usd: 500, currency: "usd", plan: "pro", period: "month" },
  "pro-annual": { mode: "subscription", amount_usd: 5000, currency: "usd", plan: "pro", period: "year" },
};

// plan id -> the row it grants. Every plan of this project grants Pro; a
// tier's own period still decides what is charged.
export const PLAN_LIMIT_KEYS = { pro: "pro", "pro-annual": "pro" };

// A tier must be asked for with its approved period: a monthly price on a
// yearly plan (or the reverse) is a wrong-period checkout, rejected.
export const PLAN_PERIOD = { pro: "month", "pro-annual": "year" };

// Read .shipsite/plan/offline-checkout.json (copied into this repo at
// offline-checkout.json when the plan ships it): the offline harness the
// plan approves for checkout tests. Empty or missing plans allow rejection
// tests only — never a positive mapping assertion.
export const OFFLINE_PLAN_IDS = readOfflinePlanIds();

function readOfflinePlanIds() {
  try {
    // Node-only test input, never bundled into the Worker: the Worker's
    // import of this module is synchronous and never reaches it.
    if (typeof process === "undefined" || typeof process.versions !== "object") return [];
    if (typeof require !== "function") return [];
    const path = require("node:path");
    const fs = require("node:fs");
    const here = typeof __dirname === "string" ? __dirname : process.cwd();
    const file = path.resolve(here, "../.shipsite/plan/offline-checkout.json");
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || !Array.isArray(raw.plans) || raw.plans.length === 0) return [];
    return raw.plans.map((p) => (p && typeof p.planId === "string" ? p.planId : "")).filter(Boolean);
  } catch {
    return [];
  }
}

// 32 hex chars, compared without leaking which bytes differ.
const HEX32 = /^[0-9a-f]{32}$/i;

const wantsRedirect = (request) =>
  (request.headers.get("accept") || "").includes("text/html");

const stripeSecret = (env) => env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY || null;

// The site's own webhook secret: Stripe's signing secret when it is bound,
// otherwise OWNER_RELAY_SECRET (the same key the relay signs with).
export const webhookSecret = (env) =>
  env.STRIPE_WEBHOOK_SECRET || env.PAYMENT_WEBHOOK_SECRET || env.OWNER_RELAY_SECRET || null;

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const mac = await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(message)
  );
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Constant-time comparison of two equal-length strings (Web Crypto has no
// timingSafeEqual; this compares without an early return).
function constantTimeEquals(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// The origin a redirect should return to (the request's own origin).
function originFrom(request) {
  try { return new URL(request.url).origin; } catch { return ""; }
}

// The provider transport seam. The offline harness (scripts/
// offline-checkout.test.mjs) replaces this with a mock that captures the
// exact request and never touches the network; the Worker always uses fetch.
export const providerTransport = {
  async request(secret, path, method, params) {
    return stripeFetch(secret, path, method, params);
  },
};

// Form-encoded Stripe API call. Returns the parsed JSON body, or null on a
// non-2xx or network failure. No network is ever reached from the offline
// harness: it injects its own fetch over this seam.
async function stripeFetch(secret, path, method, params) {
  const form = new URLSearchParams();
  // Stripe wants bracket-flattened form fields (line_items[0][price]=… and so
  // on, at any nesting depth); String(object) would send "[object Object]".
  const flattenParams = (key, value) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) value.forEach((v, i) => flattenParams(`${key}[${i}]`, v));
    else if (typeof value === "object") for (const [k, v] of Object.entries(value)) flattenParams(`${key}[${k}]`, v);
    else form.set(key, String(value));
  };
  for (const [key, value] of Object.entries(params || {})) flattenParams(key, value);
  try {
    const res = await fetch(`https://api.stripe.com${path}`, {
      method,
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/x-www-form-urlencoded" },
      body: method === "GET" ? undefined : form,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

// Every Stripe event this project acts on. Anything else is acknowledged with
// no side effect (owner-accounts.md: unrelated notifications are harmless).
const PAY_EVENT_TYPES = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "invoice.paid",
  "invoice.payment_succeeded",
  "invoice.payment_failed",
  "charge.refunded",
  "charge.dispute.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "payment_intent.succeeded",
]);

// The raw UTF-8 bytes of the request body, read exactly as they arrive.
async function rawBody(request) {
  if (typeof request.arrayBuffer === "function") {
    return Buffer.from(await request.arrayBuffer()).toString("utf8");
  }
  return String(await request.text());
}

// A probe is recognised from its raw body only: the exact signed payload,
// before parsing and before anything else runs.
function probeOf(request) {
  const probe = '{"type":"shipsite.relay.probe","project":"prj_8dfdf1f5-ca4","host":"commodityprices.org"}';
  return typeof request.__shipsiteRawBody === "string"
    ? request.__shipsiteRawBody === probe
    : false;
}

// Verify freshness and the Stripe-Signature header over the raw body in
// constant time (no early return, no logging of the header or the value).
async function verifyProbeSignature(signature, secret, raw, tolerance = 300) {
  if (typeof signature !== "string" || !signature) return false;
  const parts = signature.split(",");
  let timestamp = null;
  const signatures = [];
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === "t" && value) timestamp = value;
    else if (key === "v1" && value) signatures.push(value);
  }
  if (!timestamp || !/^\d{1,15}$/.test(timestamp) || signatures.length === 0) return false;
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > tolerance) return false;
  const expected = await hmacHex(secret, `${timestamp}.${raw}`);
  let ok = false;
  for (const candidate of signatures) {
    // Constant time for equal-length candidates; a wrong length can never match.
    if (candidate.length !== expected.length) continue;
    if (constantTimeEquals(candidate, expected)) ok = true;
  }
  return ok;
}

// The signed probe: verified first, then matched against this project and
// this host — never against values inferred from the probe — and answered
// with the hostname. A mismatch on either field answers 403.
async function handleRelayProbe(request, env, secret, rawIn) {
  let raw = typeof rawIn === "string"
    ? rawIn
    : typeof request.__shipsiteRawBody === "string"
      ? request.__shipsiteRawBody
      : await rawBody(request);
  const signature = request.headers.get("stripe-signature") || request.headers.get("Stripe-Signature");
  let valid = false;
  try {
    valid = await verifyProbeSignature(signature, secret, raw);
  } catch {
    valid = false;
  }
  if (!valid) return json({ error: "invalid_signature" }, 401);

  let event = null;
  try { event = JSON.parse(raw); } catch { event = null; }
  const project = event && typeof event.project === "string" ? event.project : "";
  const host = event && typeof event.host === "string" ? event.host : "";
  const configured = relayHost(env);
  if (project !== (env.SHIPSITE_PROJECT_ID || "") || !configured || !host || host !== configured) {
    return json({ error: "probe_mismatch" }, 403);
  }
  return new Response(null, {
    status: 204,
    headers: { "X-Shipsite-Relay-Host": configured },
  });
}

// The project's own order (a durable row written before the redirect), or null.
async function loadOrderBySession(env, sessionId) {
  if (!env.DB || !sessionId) return null;
  const row = await env.DB.prepare(
    "SELECT id, buyer_email, plan, status FROM orders WHERE stripe_session_id = ?1"
  ).bind(sessionId).first();
  return row || null;
}

async function loadOrderByPaymentIntent(env, paymentIntentId) {
  if (!env.DB || !paymentIntentId) return null;
  const row = await env.DB.prepare(
    "SELECT id, buyer_email, plan, status FROM orders WHERE payment_intent_id = ?1"
  ).bind(paymentIntentId).first();
  return row || null;
}

// A charge, invoice or payment intent carries the project's own metadata.
// Conflicting metadata is rejected, never reinterpreted.
function objectMatchesProject(obj, projectId) {
  const md = obj && obj.metadata ? obj.metadata : {};
  const stamped = md.shipsite_project_id || md.project_id;
  return Boolean(stamped) && stamped === projectId;
}

// Fulfil at most once across the direct webhook and the relay path: the dedupe
// row is claimed first and the status flip is conditional on the claim.
export async function fulfilOrder(env, orderId, order, eventId, eventType) {
  if (!env.DB) return false;
  const claimed = await env.DB.prepare(
    "INSERT INTO ship_event (event_id, event_type, provider_order_id, refund_id, created_at) " +
    "VALUES (?1, ?2, ?3, NULL, ?4) ON CONFLICT(event_id) DO NOTHING"
  ).bind(eventId, eventType || "order_paid", orderId, nowISO()).run();
  if (claimed && claimed.meta && claimed.meta.changes === 0) return false;
  const res = await env.DB.prepare(
    "UPDATE orders SET status = 'paid', paid_at = COALESCE(paid_at, ?2) WHERE id = ?1 AND status != 'paid'"
  ).bind(orderId, nowISO()).run();
  const changed = !res || !res.meta || res.meta.changes > 0;
  if (changed) await grantPlan(env, order.buyer_email, order.plan);
  return changed;
}

// POST /api/pay/relay — the owner's relay endpoint, alongside the direct
// /api/pay/webhook callback. Fails closed without OWNER_RELAY_SECRET: no
// secret, no acceptance, ever. The signed probe (shipsite.relay.probe) is
// recognised before any transaction validation and never touches business
// data; every other relayed body goes through the same live-mode event
// pipeline as the webhook, so fulfilment happens once across both paths.
export async function handleRelay(request, env) {
  const secret = env.OWNER_RELAY_SECRET;
  if (!secret) return json({ error: "relay_secret_missing" }, 403);

  // Read the raw bytes exactly once, before anything can consume the stream.
  const raw = typeof request.__shipsiteRawBody === "string"
    ? request.__shipsiteRawBody
    : await rawBody(request);
  if (!raw) return json({ error: "empty_body" }, 400);

  let event = null;
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  // The probe uses type, project and host only — no transaction id, no data.
  // Handle it before transaction validation, verified and matched against the
  // configured project and hostname.
  if (event && event.type === "shipsite.relay.probe") {
    return handleRelayProbe(request, env, secret, raw);
  }

  // A real relayed payment event: verify with OWNER_RELAY_SECRET (constant
  // time, freshness-checked), then run the shared pipeline. Events without an
  // id are refused, so a probe-shaped or id-less event can never grant.
  const verified = await verifySignedEvent(
    { headers: request.headers, text: async () => raw },
    secret
  );
  if (!verified.ok) {
    return json({ error: verified.reason || "invalid_signature" }, 401);
  }
  if (!verified.event || !verified.event.id) {
    return json({ error: "missing_event_id" }, 400);
  }
  return handlePayEvent(env, verified.event);
}

// Verified signature + raw body, whatever secret the path names. Fails closed:
// no secret, no signature, stale timestamp or a mismatching MAC all refuse.
export async function verifySignedEvent(request, secret, opts = {}) {
  const body = await request.text();
  const sigHeader = request.headers.get("stripe-signature") || "";
  if (!secret) return { ok: false, reason: "secret_missing", body };
  const t = sigHeader.match(/(?:^|,)t=([^,]+)/)?.[1];
  const v1 = [...sigHeader.matchAll(/v1=([0-9a-f]+)/gi)].map((m) => m[1]);
  if (!t || v1.length === 0) return { ok: false, reason: "bad_signature", body };
  const tolerance = opts.toleranceSeconds ?? 300;
  if (!Number.isFinite(Number(t)) || Math.abs(Date.now() / 1000 - Number(t)) > tolerance) {
    return { ok: false, reason: "stale_timestamp", body };
  }
  const expected = await hmacHex(secret, `${t}.${body}`);
  const matched = v1.some((candidate) => constantTimeEquals(expected, candidate));
  if (!matched) return { ok: false, reason: "bad_signature", body };
  let event;
  try {
    event = JSON.parse(body);
  } catch {
    return { ok: false, reason: "bad_json", body };
  }
  return { ok: true, body, event };
}

async function verifyStripeSignature(request, env) {
  return verifySignedEvent(request, stripeSecret(env));
}

async function grantPlan(env, email, plan) {
  const limitKey = PLAN_LIMIT_KEYS[plan] || plan;
  if (!env.DB) return;
  await env.DB.prepare(
    "INSERT INTO plans (buyer_email, plan, status, updated_at) VALUES (?1, ?2, 'active', ?3) " +
    "ON CONFLICT(buyer_email, plan) DO UPDATE SET status = 'active', updated_at = ?3"
  ).bind(email, limitKey, nowISO()).run();
  await env.DB.prepare(
    "INSERT INTO usage_counters (user_key, metric, period_start, period_end, used, limit_value, updated_at) " +
    "VALUES (?1, ?2, ?3, ?4, 0, 999999, ?5) " +
    "ON CONFLICT(user_key, metric) DO UPDATE SET limit_value = 999999, updated_at = ?5"
  ).bind(`plan:${email}`, limitKey, nowISO().slice(0, 7) + "-01", nowISO().slice(0, 7) + "-31", nowISO()).run();
}

async function revokePlan(env, email, plan) {
  if (!env.DB) return;
  const limitKey = PLAN_LIMIT_KEYS[plan] || plan;
  await env.DB.prepare(
    "UPDATE plans SET status = 'revoked', updated_at = ?3 WHERE buyer_email = ?1 AND plan = ?2"
  ).bind(email, limitKey, nowISO()).run();
}

// One shared fulfilment body for the direct webhook and the relay path, so a
// buyer is granted once no matter which path delivers the same event first.
async function processStripeEvent(env, event) {
  const reply = (body, status = 200) => ({ body, status });
  const type = event && event.type;
  const projectId = env.SHIPSITE_PROJECT_ID || "";
  const data = event && event.data && event.data.object ? event.data.object : null;

  // Probes never carry an event and never reach business data.
  if (!type || !data) return reply({ received: true, ignored: true });

  if (!PAY_EVENT_TYPES.has(type)) return reply({ received: true, ignored: true });

  // Replay protection: one row per event id, claimed before any side effect.
  if (env.DB) {
    const dup = await env.DB.prepare(
      "SELECT event_id FROM ship_event WHERE event_id = ?1"
    ).bind(String(event.id || "")).first();
    if (dup) return reply({ received: true, duplicate: true });
  }

  // Live mode only: test-mode traffic never fulfils on this project's live
  // orders (owner-accounts.md: test keys never touch the live database).
  if (event.livemode !== true && event.live_mode !== true) {
    return reply({ received: true, ignored: true, reason: "not_live_mode" });
  }

  // --- Checkout sessions: the durable order is the source of truth ---
  if (
    type === "checkout.session.completed" ||
    type === "checkout.session.async_payment_succeeded" ||
    type === "checkout.session.async_payment_failed"
  ) {
    if (type === "checkout.session.async_payment_failed") {
      return reply({ received: true, ignored: true, reason: "payment_failed" });
    }
    if (data.payment_status !== "paid") {
      return reply({ received: true, ignored: true, reason: "not_paid" });
    }
    const order = await loadOrderBySession(env, data.id);
    if (!order) return reply({ received: true, ignored: true, reason: "unknown_order" });
    if (!objectMatchesProject(data, projectId)) {
      return reply({ error: "project_mismatch" }, 400);
    }
    const meta = data.metadata || {};
    // Both sides compare the plan the order grants (PLAN_LIMIT_KEYS), not the
    // tier id: a "pro-annual" order and a "pro-annual" metadata plan both
    // grant "pro", so they match; "pro" vs "pro-annual" tiers never cross.
    if (meta.plan && PLAN_LIMIT_KEYS[meta.plan] !== PLAN_LIMIT_KEYS[order.plan]) {
      return reply({ error: "plan_mismatch" }, 400);
    }
    const customerEmail = data.customer_details && data.customer_details.email;
    if (customerEmail && order.buyer_email && customerEmail.toLowerCase() !== order.buyer_email.toLowerCase()) {
      return reply({ error: "purchaser_mismatch" }, 400);
    }
    if (data.amount_total != null) {
      const tier = TIERS[order.plan];
      if (tier && Number(data.amount_total) !== tier.amount_usd) {
        return reply({ error: "amount_mismatch" }, 400);
      }
      const currency = (data.currency || "").toLowerCase();
      if (tier && currency && currency !== tier.currency) {
        return reply({ error: "currency_mismatch" }, 400);
      }
    }
    const fulfilled = await fulfilOrder(env, order.id, order, String(event.id), type);
    return reply({ received: true, fulfilled });
  }

  // --- Paid invoice renewals and first subscription payments ---
  if (type === "invoice.paid" || type === "invoice.payment_succeeded") {
    if (data.paid !== true && data.status !== "paid") {
      return reply({ received: true, ignored: true, reason: "invoice_not_paid" });
    }
    const pi = data.payment_intent;
    const piId = typeof pi === "string" ? pi : pi && pi.id;
    const order = await loadOrderByPaymentIntent(env, piId);
    if (!order) return reply({ received: true, ignored: true, reason: "unknown_order" });
    const invMeta = data.metadata || {};
    const piMeta = pi && typeof pi === "object" && pi.metadata ? pi.metadata : {};
    if (!objectMatchesProject(invMeta, projectId) && !objectMatchesProject(piMeta, projectId)) {
      return reply({ error: "project_mismatch" }, 400);
    }
    const tier = TIERS[order.plan];
    if (tier) {
      const amount = data.amount_paid != null ? Number(data.amount_paid) : null;
      if (amount != null && amount !== tier.amount_usd) {
        return reply({ error: "amount_mismatch" }, 400);
      }
      const currency = (data.currency || "").toLowerCase();
      if (currency && currency !== tier.currency) {
        return reply({ error: "currency_mismatch" }, 400);
      }
    }
    const customerEmail = data.customer_email || (data.customer_details && data.customer_details.email);
    if (customerEmail && order.buyer_email && customerEmail.toLowerCase() !== order.buyer_email.toLowerCase()) {
      return reply({ error: "purchaser_mismatch" }, 400);
    }
    const fulfilled = await fulfilOrder(env, order.id, order, String(event.id), type);
    return reply({ received: true, fulfilled });
  }

  // --- A direct PaymentIntent payment (one-time pack) ---
  if (type === "payment_intent.succeeded") {
    const order = await loadOrderByPaymentIntent(env, data.id);
    if (!order) return reply({ received: true, ignored: true, reason: "unknown_order" });
    if (!objectMatchesProject(data, projectId)) {
      return reply({ error: "project_mismatch" }, 400);
    }
    const tier = TIERS[order.plan];
    if (tier) {
      if (Number(data.amount) !== tier.amount_usd) return reply({ error: "amount_mismatch" }, 400);
      const currency = (data.currency || "").toLowerCase();
      if (currency && currency !== tier.currency) return reply({ error: "currency_mismatch" }, 400);
    }
    const fulfilled = await fulfilOrder(env, order.id, order, String(event.id), type);
    return reply({ received: true, fulfilled });
  }

  // --- Refunds: revoke the plan the refund belongs to, once per refund id ---
  if (type === "charge.refunded") {
    const refund = data.refunds && data.refunds.data && data.refunds.data[0]
      ? data.refunds.data[0]
      : null;
    const refundId = refund && refund.id ? refund.id : data.latest_refund;
    if (!refundId) return reply({ received: true, ignored: true, reason: "no_refund_id" });
    if (env.DB) {
      const seen = await env.DB.prepare(
        "SELECT event_id FROM ship_event WHERE refund_id = ?1"
      ).bind(String(refundId)).first();
      if (seen) return reply({ received: true, duplicate: true });
    }
    const piId = typeof data.payment_intent === "string"
      ? data.payment_intent
      : data.payment_intent && data.payment_intent.id;
    const order = await loadOrderByPaymentIntent(env, piId);
    if (!order) return reply({ received: true, ignored: true, reason: "unknown_order" });
    if (env.DB) {
      await env.DB.prepare(
        "INSERT INTO ship_event (event_id, event_type, provider_order_id, refund_id, created_at) " +
        "VALUES (?1, 'refund', ?2, ?3, ?4) ON CONFLICT(event_id) DO NOTHING"
      ).bind(String(event.id), order.id, String(refundId), nowISO()).run();
      await env.DB.prepare(
        "UPDATE orders SET status = 'refunded', refunded_at = ?2 WHERE id = ?1"
      ).bind(order.id, nowISO()).run();
    }
    await revokePlan(env, order.buyer_email, order.plan);
    return reply({ received: true, refunded: true });
  }

  // --- Cancellation: the plan stays until the paid period runs out ---
  if (type === "customer.subscription.updated" || type === "customer.subscription.deleted") {
    const subId = typeof data.id === "string" ? data.id : "";
    if (!subId) return reply({ received: true, ignored: true, reason: "no_subscription" });
    const status = data.status;
    const canceled = status === "canceled" || type === "customer.subscription.deleted";
    const pastDue = status === "unpaid" || status === "incomplete_expired";
    if (!canceled && !pastDue) {
      return reply({ received: true, ignored: true, reason: "subscription_active" });
    }
    if (!objectMatchesProject(data, projectId)) {
      return reply({ error: "project_mismatch" }, 400);
    }
    if (env.DB) {
      const row = await env.DB.prepare(
        "SELECT id, buyer_email, plan FROM orders WHERE subscription_id = ?1 LIMIT 1"
      ).bind(subId).first();
      if (row) {
        await revokePlan(env, row.buyer_email, row.plan);
        await env.DB.prepare(
          "UPDATE orders SET status = 'canceled', canceled_at = ?2 WHERE id = ?1 AND status = 'paid'"
        ).bind(row.id, nowISO()).run();
      } else {
        // No durable order for this subscription: revoke by the customer the
        // subscription names, never by a guess.
        const email = data.metadata && data.metadata.buyer_email;
        if (email) await revokePlan(env, email, "pro");
      }
    }
    return reply({ received: true, canceled: true });
  }

  if (type === "charge.dispute.created") {
    return reply({ received: true, ignored: true, reason: "dispute_logged" });
  }

  return reply({ received: true, ignored: true });
}

export async function fulfillStripeEvent(event, env) {
  if (!event || typeof event !== "object" || !event.type) throw new Error("invalid_stripe_event");
  const result = await processStripeEvent(env, event);
  if (!result || result.status >= 400) {
    throw new Error((result && result.body && result.body.error) || "stripe_fulfillment_failed");
  }
  return { received: true };
}

export async function handlePayEvent(env, event) {
  try {
    const out = await fulfillStripeEvent(event, env);
    return json(out, 200);
  } catch (error) {
    console.error("stripe fulfillment failed", error?.message || error);
    return json({ error: "fulfillment_failed" }, 500);
  }
}

// Stamp the project's own order on the checkout session and on the
// subscription or PaymentIntent, so every later event can be matched to it.
function shipsiteOrderMetadata(env, order, plan) {
  const md = {
    shipsite_project_id: env.SHIPSITE_PROJECT_ID || "",
    order_id: order.id,
    buyer_email: order.buyer_email,
    plan,
  };
  if (order.subscription_id) md.subscription_id = order.subscription_id;
  if (order.payment_intent_id) md.payment_intent_id = order.payment_intent_id;
  return md;
}

export async function handleCheckout(request, env) {
  // A visitor who opens this address by clicking (browser navigation) must
  // never land on raw JSON: navigations get a redirect to the hosted
  // checkout, or back to the pricing page with a plain-words message; the
  // page's own fetch calls keep the JSON answers.
  const isNavigation =
    request.headers.get("sec-fetch-mode") === "navigate" ||
    (request.headers.get("accept") || "").includes("text/html");
  const siteOriginRaw = (env.NEXT_PUBLIC_SITE_URL || "").replace(/\/+$/, "") || originFrom(request);
  const navigationAnswer = (status, message) =>
    isNavigation
      ? new Response(null, {
          status: 303,
          headers: {
            location: `${siteOriginRaw}/pricing/?checkout=unavailable${message ? `&message=${encodeURIComponent(message)}` : ""}`,
            "cache-control": "no-store",
          },
        })
      : null;
  if (!env.DB) return navigationAnswer(503, "Checkout is not available right now.") || json({ error: "database_unavailable" }, 503);
  const secret = stripeSecret(env);
  if (!secret) return navigationAnswer(503, "Checkout is not available right now.") || json({ error: "payment_not_configured" }, 503);
  // The site's environment decides the mode, never which key happens to be
  // bound: production charges with a live key, the preview with the test
  // key. A live key on the preview (or a test key on production) is a
  // misconfiguration, refused.
  const modeFromKey = secret.startsWith("sk_live_") || secret.startsWith("rk_live_") ? "live" : "test";
  const siteMode = env.SHIPSITE_ENVIRONMENT === "production" ? "live" : "test";
  if (modeFromKey !== siteMode) return navigationAnswer(503, "Checkout is not available right now.") || json({ error: "payment_not_configured" }, 503);
  const body = await request.json().catch(() => ({}));
  const plan = body.plan || new URL(request.url).searchParams.get("plan");
  const tier = TIERS[plan];
  if (!tier) return navigationAnswer(400, "That plan is not available.") || json({ error: "invalid_plan" }, 400);
  const priceId = plan === "pro-annual"
    ? env.PAYMENT_PRICE_PRO_ANNUAL
    : env.PAYMENT_PRICE_PRO;
  if (!priceId) return navigationAnswer(503, "Checkout is not available right now.") || json({ error: "price_not_configured" }, 503);

  // Return to the site's own verified origin (NEXT_PUBLIC_SITE_URL), never a
  // bare request host a preview placeholder could spoof; the request origin
  // is the fallback when the var is absent.
  const siteOrigin = siteOriginRaw;
  const orderId = "ord_" + crypto.randomUUID().replace(/-/g, "").slice(0, 24);
  const metadata = {
    shipsite_project_id: env.SHIPSITE_PROJECT_ID || "",
    shipsite_tier_id: plan,
    plan,
    order_id: orderId,
    amount_usd: String(tier.amount_usd),
    currency: tier.currency,
  };
  const session = await providerTransport.request(secret, "/v1/checkout/sessions", "POST", {
    mode: tier.mode,
    client_reference_id: orderId,
    success_url: `${siteOrigin}/pricing/?checkout=success`,
    cancel_url: `${siteOrigin}/pricing/?checkout=cancelled`,
    line_items: [{ price: priceId, quantity: 1 }],
    allow_promotion_codes: true,
    metadata,
    ...(tier.mode === "subscription"
      ? { subscription_data: { metadata } }
      : { payment_intent_data: { metadata } }),
  });
  if (!session || !session.id) return json({ error: "checkout_failed" }, 502);

  // The durable order is written before the redirect (never granted from it).
  const email = body.email || "guest@" + session.id.slice(4) + ".invalid";
  await env.DB.prepare(
    "INSERT INTO orders (id, buyer_email, plan, amount_usd, currency, status, stripe_session_id, payment_intent_id, subscription_id, created_at, updated_at) " +
    "VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6, NULL, NULL, ?7, ?7) " +
    "ON CONFLICT(id) DO UPDATE SET updated_at = ?7"
  ).bind(orderId, email, plan, tier.amount_usd, tier.currency, session.id, nowISO()).run();
  await env.DB.prepare(
    "INSERT INTO checkout_session_events (session_id, event, order_id, payload_json, created_at) " +
    "VALUES (?1, 'checkout_started', ?2, ?3, ?4) ON CONFLICT DO NOTHING"
  ).bind(session.id, orderId, JSON.stringify({ plan, amount_usd: tier.amount_usd, currency: tier.currency, shipsite_project_id: env.SHIPSITE_PROJECT_ID || "" }), nowISO()).run();

  // A browser navigation that got this far has a hosted checkout to go to:
  // send it there, never the JSON body (the page's fetch keeps the JSON).
  if (isNavigation && session.url) {
    return new Response(null, {
      status: 303,
      headers: { location: session.url, "cache-control": "no-store" },
    });
  }
  return json({ url: session.url, session_id: session.id });
}

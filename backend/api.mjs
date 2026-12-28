// Commodity Prices backend routes (backend-contract.md, WORKER_REQUIRED).
// Auth: Google only, sessions in D1. Payments: Stripe only. Contact: D1.
// No metered use, no analytics table — page analytics use the site's own id.

import { handleCheckout, handleRelay, fulfillStripeEvent, verifySignedEvent, webhookSecret } from "./_relay.mjs";

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

const SESSION_COOKIE = "shipsite_session";
const LEGACY_SESSION_COOKIE = "cp_session";

function getCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const nowISO = () => new Date().toISOString();

async function getSession(request, env) {
  if (!env.DB) return null;
  const token = getCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    "SELECT id, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ?1"
  ).bind(tokenHash).first();
  if (!row) return null;
  if (row.expires_at <= nowISO()) {
    await env.DB.prepare("DELETE FROM shipsite_sessions WHERE id = ?1").bind(row.id).run();
    return null;
  }
  return row;
}

function cookieAttrs(maxAgeSeconds, httpOnly = true) {
  return ["Path=/", httpOnly ? "HttpOnly" : "", "Secure", "SameSite=Lax", "Max-Age=" + maxAgeSeconds].filter(Boolean).join("; ");
}

const wantsRedirect = (request) =>
  (request.headers.get("accept") || "").includes("text/html");


// 16 lowercase hex for an event id ("evt_" prefix for rows kept from a page's
// POST; "evs_" is the Worker's own purchase-family id space, never a page's).
const randomHex = (bytes) =>
  [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");

// Purchase-family events the Worker's own code writes to shipsite_events.
// A browser is never trusted to report them (owner-accounts.md, "Events"):
// a client could otherwise fake a purchase. Kept as one set beside the
// "server_" prefix check below.
const SERVER_ONLY_EVENT_NAMES = new Set([
  "checkout_started",
  "checkout_completed",
  "checkout_expired",
  "checkout_error",
  "payment_failed",
  "purchase",
  "refund",
  "paid_task",
]);

const stripeSecret = (env) => env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY || null;

// The catalog checkout charges with, read from the Worker's own env (the ids
// are not secret; the keys stay on the Worker and are never echoed). A tier
// with no price id of its own is missing from the catalog and ready stays
// false: "ready" means the catalog, the sale gate and the provider are all
// ready (owner-accounts.md, Payments status).
const STATUS_CATALOG = [
  ["pro", "PAYMENT_PRICE_PRO"],
  ["pro-annual", "PAYMENT_PRICE_PRO_ANNUAL"],
];

// Read-only payment status: project, live/test mode, bindings and the
// matching approved products. Never a credential, never a price lookup.
async function handleStatus(request, env) {
  const secret = stripeSecret(env);
  const keysBound = Boolean(secret);
  const mode = !keysBound
    ? "setup"
    : (secret.startsWith("sk_live_") || secret.startsWith("rk_live_") ? "live" : "test");
  const dbBound = Boolean(env.DB);
  const project = env.SHIPSITE_PROJECT_ID || "";
  const products = {};
  for (const [tierId, envName] of STATUS_CATALOG) {
    const priceId = env[envName];
    if (typeof priceId === "string" && priceId) products[tierId] = priceId;
  }
  const catalogReady =
    Object.keys(products).length === STATUS_CATALOG.length;
  const saleGateReady = env.PUBLIC_SALES_ALLOWED === true || env.PUBLIC_SALES_ALLOWED === "true";
  // Sales are still closed for this launch (free first): ready reports the
  // payment setup only, and checkout stays closed while it is false.
  const ready = Boolean(keysBound && dbBound && catalogReady && saleGateReady);
  return json({
    project,
    mode,
    keysBound,
    dbBound,
    products,
    ready,
    checkoutReady: saleGateReady,
    checkoutUnavailable: saleGateReady ? null : !catalogReady ? "catalog_incomplete" : !dbBound ? "database_unavailable" : "payment_not_configured",
  });
}

const PLAN_LIMITS = {
  free: { tier: "free", saved_views_limit: 0, batch_export: false },
  pro: { tier: "pro", saved_views_limit: 50, batch_export: true },
};

export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/")) return null;

  // --- auth ---
  if (path === "/api/auth/me" && request.method === "GET") {
    const session = await getSession(request, env);
    if (!session) return json({ signedIn: false }, 401);
    let identity = null;
    try {
      identity = await env.DB.prepare(
        "SELECT name, picture FROM shipsite_auth_identities WHERE (user_sub = ?1 OR LOWER(email) = LOWER(?2)) ORDER BY updated_at_ms DESC LIMIT 1"
      ).bind(session.user_sub, session.user_email).first();
    } catch { identity = null; }
    let plan = "free";
    let subscription = false;
    try {
      const active = await env.DB.prepare(
        "SELECT plan, status FROM plans WHERE buyer_email = ?1 AND status = 'active' ORDER BY updated_at DESC LIMIT 1"
      ).bind(session.user_email).first();
      if (active && active.plan && active.plan !== "free") {
        plan = active.plan;
        subscription = true;
      }
    } catch { /* plans table absent in a minimal offline test */ }
    return json({
      signedIn: true,
      user: {
        email: session.user_email,
        name: (identity && identity.name) || session.user_email.split("@")[0],
        picture: (identity && identity.picture) || null,
      },
      plan,
      subscription,
    });
  }

  if (path === "/api/auth/logout" && (request.method === "POST" || request.method === "GET")) {
    if (env.DB) {
      const token = getCookie(request, SESSION_COOKIE);
      if (token) {
        const tokenHash = await sha256Hex(token);
        await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?1").bind(tokenHash).run();
      }
      const legacySid = getCookie(request, LEGACY_SESSION_COOKIE);
      if (legacySid) {
        try { await env.DB.prepare("DELETE FROM auth_sessions WHERE id = ?1").bind(legacySid).run(); } catch {}
      }
    }
    const headers = new Headers({ "cache-control": "no-store" });
    headers.append("set-cookie", "shipsite_session=; " + cookieAttrs(0, true));
    headers.append("set-cookie", "shipsite_session_hint=; " + cookieAttrs(0, false));
    headers.append("set-cookie", "cp_session=; " + cookieAttrs(0, true));
    const accept = request.headers.get("accept") || "";
    const isFetch = request.headers.get("x-requested-with") === "fetch" || (accept.includes("application/json") && !accept.includes("text/html"));
    if (!isFetch && (request.mode === "navigate" || accept.includes("text/html"))) {
      headers.set("location", new URL("/", request.url).toString());
      return new Response(null, { status: 303, headers });
    }
    headers.set("content-type", "application/json; charset=utf-8");
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  }

  if (path === "/api/pay/plan" && request.method === "GET") {
    const session = await getSession(request, env);
    if (!session) return json(PLAN_LIMITS.free);
    const plan = await env.DB.prepare(
      "SELECT plan, status FROM plans WHERE buyer_email = ?1"
    ).bind(session.user_email).first();
    if (plan && plan.status === "active") return json(PLAN_LIMITS[plan.plan] || PLAN_LIMITS.pro);
    return json(PLAN_LIMITS.free);
  }

  if (path === "/api/pay/portal" && request.method === "GET") {
    // A visitor who clicks the manage/cancel link must land on a page, never
    // on raw JSON; navigations go back to the pricing page with plain words.
    const isNavigation =
      request.headers.get("sec-fetch-mode") === "navigate" ||
      (request.headers.get("accept") || "").includes("text/html");
    const navAnswer = (message) =>
      isNavigation
        ? Response.redirect(`${url.origin}/pricing/?portal=${message}`, 303)
        : null;
    const secret = stripeSecret(env);
    if (!secret) return navAnswer("unavailable") || json({ error: "stripe_not_connected" }, 503);
    const session = await getSession(request, env);
    if (!session) return navAnswer("sign-in-first") || json({ error: "sign_in_required" }, 401);
    const res = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        customer_email_hint: session.user_email,
        return_url: url.origin + "/pricing/",
      }),
    });
    const created = await res.json();
    if (!created.url) return json({ error: "stripe_error" }, 502);
    return Response.redirect(created.url, 303);
  }

  // --- contact ---
  if (path === "/api/_site/contact" && request.method === "POST") {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ error: "bad_request" }, 400);
    }
    // The form posts only what its fields carry (email, message, path); an
    // omitted name falls back to the visitor's email instead of a blank row.
    const name = String(payload.name || payload.email || "").trim().slice(0, 200);
    const email = String(payload.email || "").trim().slice(0, 320);
    const message = String(payload.message || "").trim().slice(0, 5000);
    if (!email.includes("@") || !message) return json({ error: "bad_request" }, 400);
    const recent = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM shipsite_contact_messages WHERE email = ?1 AND created_at > ?2"
    ).bind(email, new Date(Date.now() - 10 * 60 * 1000).toISOString()).first();
    if (recent && recent.n >= 10) return json({ error: "rate_limited" }, 429);
    await env.DB.prepare(
      "INSERT INTO shipsite_contact_messages (id, name, email, message, created_at) VALUES (?1, ?2, ?3, ?4, ?5)"
    ).bind(crypto.randomUUID(), name || "Visitor", email, message, nowISO()).run();
    return json({ ok: true });
  }

  // --- site events: each validated event is persisted to the site's own
  // shipsite_events record BEFORE the route acknowledges, so a 2xx means the
  // row exists for the owner's analytics to read. The plan's measurement
  // contract (owner-accounts.md "Events"): one helper, the server-only names
  // refused with a 400 and nothing stored, the client's probe and entrance
  // flags and the build's site_version_id kept, and an acknowledgement the
  // page never has to wait on. Aggregate mode holds: the kit sends no sid at
  // all, never an IP, and consent is the visitor's own (in "session" mode the
  // kit sends nothing without it).

  if (path === "/api/_site/events" && request.method === "POST") {
    let payload;
    try {
      payload = await request.json();
    } catch {
      // sendBeacon's blob can arrive as text on some paths: acknowledge and
      // store nothing rather than 500 on a body the page cannot help.
      return new Response(null, { status: 204 });
    }
    const raw = Array.isArray(payload?.events) ? payload.events : [payload];
    const stored = [];
    for (const event of raw) {
      const name = typeof event?.name === "string" ? event.name.trim().slice(0, 64) : "";
      // A body the Worker cannot read as an event is refused with 400, never
      // dropped in silence: a 2xx means the row exists (owner-accounts.md).
      if (!/^[a-z][a-z0-9_]{1,39}$/.test(name)) return json({ error: "bad_name" }, 400);
      // Server-only names: only the Worker's own code writes these, straight
      // into shipsite_events; a browser may never post one.
      if (SERVER_ONLY_EVENT_NAMES.has(name) || name.startsWith("server_")) {
        return json({ error: "server_only_event" }, 400);
      }
      const props = event?.props && typeof event.props === "object" && !Array.isArray(event.props) ? event.props : {};
      // An explicit measurement mode of "none" means the site measures
      // nothing: acknowledge and store nothing, whatever else the body claims.
      if (props?.mode === "none" || event?.mode === "none") continue;
      const marked = (value) => value === 1 || value === true || (typeof value === "string" && /^(1|true)$/i.test(String(value).trim()));
      const probe = marked(props.probe) || marked(props.synthetic) || marked(props.is_test) || marked(props.qa_probe) ? 1 : 0;
      const entrance = marked(props.entrance) ? 1 : 0;
      const siteVersion = typeof props.site_version_id === "string" && /^ver_[a-zA-Z0-9_.-]{1,124}$/.test(props.site_version_id)
        ? props.site_version_id.slice(0, 128) : null;
      const kept = { ...props };
      if (siteVersion && !kept.site_version_id) kept.site_version_id = siteVersion;
      stored.push({
        // "evt_" is the id space of rows the Worker keeps from a page's POST;
        // "evs_" is the Worker's own purchase-family space (owner-accounts.md).
        id: "evt_" + randomHex(16),
        name,
        page_path: typeof event?.path === "string" ? (event.path.split(/[?#]/)[0] || "/").slice(0, 300) : null,
        sid: typeof event?.sid === "string" && /^[0-9a-f]{16}$/.test(event.sid) ? event.sid : null,
        props_json: JSON.stringify(kept).slice(0, 2000),
        site_version_id: siteVersion,
        probe,
        entrance,
        created_at: nowISO()
      });
    }
    // Every row is written before the acknowledgement: the count below is
    // rows actually stored, never rows built, so a 2xx with stored: n claims
    // n rows exist for the owner's analytics to read.
    let saved = 0;
    for (const row of stored) {
      try {
        await env.DB.prepare(
          "INSERT INTO shipsite_events (id, name, page_path, sid, props_json, site_version_id, probe, entrance, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)"
        ).bind(row.id, row.name, row.page_path, row.sid, row.props_json, row.site_version_id, row.probe, row.entrance, row.created_at).run();
        saved += 1;
      } catch (error) {
        // A refused row lowers the acknowledgement's count; the route still
        // answers so the page never waits on storage.
        console.error("shipsite_events insert refused", error?.message ?? error);
      }
    }
    return json({ ok: saved === stored.length, stored: saved });
  }

  // --- payments: the durable order is the source of truth; no path grants
  // from a redirect, and fulfilment runs once across direct and relay. ---
  if (path === "/api/pay/status" && request.method === "GET") {
    return handleStatus(request, env);
  }
  if (path === "/api/pay/checkout" && (request.method === "POST" || request.method === "GET")) {
    // GET serves the page's checkout anchor (<a href="/api/pay/checkout?plan=…">):
    // a plain navigation with Accept: text/html is answered with the hosted
    // checkout's 302, not a POST body.
    return handleCheckout(request, env);
  }
  if (path === "/api/pay/relay" && request.method === "POST") {
    return handleRelay(request, env);
  }
  if (path === "/api/pay/webhook" && request.method === "POST") {
    // A bad signature answers 400 before anything else runs, even when
    // checkout is unavailable (backend-contract.md).
    const verified = await verifySignedEvent(request, webhookSecret(env));
    if (!verified.ok) return json({ error: "invalid_signature" }, 400);
    try {
      const out = await fulfillStripeEvent(verified.event, env);
      return json(out || { received: true }, 200);
    } catch (error) {
      console.error("webhook fulfillment failed", error?.message || error);
      return json({ error: "fulfillment_failed" }, 500);
    }
  }

  return json({ error: "not_found" }, 404);
}

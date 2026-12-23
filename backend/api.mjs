// Commodity Prices backend routes (backend-contract.md, WORKER_REQUIRED).
// Auth: Google only, sessions in D1. Payments: Stripe only. Contact: D1.
// No metered use, no analytics table — page analytics use the site's own id.

import { handleCheckout, handleRelay, handlePayEvent, verifySignedEvent, webhookSecret } from "./_relay.mjs";

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

const SESSION_COOKIE = "cp_session";

function getCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return null;
}

const nowISO = () => new Date().toISOString();

async function getSession(request, env) {
  if (!env.DB) return null;
  const sid = getCookie(request, SESSION_COOKIE);
  if (!sid) return null;
  const row = await env.DB.prepare(
    "SELECT id, user_email, expires_at FROM auth_sessions WHERE id = ?1"
  ).bind(sid).first();
  if (!row) return null;
  if (row.expires_at <= nowISO()) {
    await env.DB.prepare("DELETE FROM auth_sessions WHERE id = ?1").bind(sid).run();
    return null;
  }
  return row;
}

function sessionCookie(sid, maxAgeSeconds) {
  const secure = " Secure;";
  const parts = [
    `${SESSION_COOKIE}=${sid}`,
    "Path=/",
    "HttpOnly;",
    secure,
    `Max-Age=${maxAgeSeconds}`,
    "SameSite=Lax",
  ];
  return parts.join("");
}

const wantsRedirect = (request) =>
  (request.headers.get("accept") || "").includes("text/html");

// The browser-facing origin for OAuth redirects: the site's own public
// address, never a workers.dev or shipsite-preview.dev host (the Google Web
// client registers only the site's own callback).
function publicOrigin(request, env) {
  for (const candidate of [env.NEXT_PUBLIC_SITE_URL, env.GOOGLE_REDIRECT_ORIGIN]) {
    if (typeof candidate !== "string") continue;
    try {
      const u = new URL(candidate);
      if (u.protocol === "https:" && !u.hostname.endsWith(".workers.dev") && !u.hostname.endsWith(".shipsite-preview.dev")) return u.origin;
    } catch { /* not a URL */ }
  }
  return new URL(request.url).origin;
}

const b64url = (bytes) => {
  let s = btoa(String.fromCharCode(...bytes));
  return s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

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

// Minimal JWT decode for Google id_token validation (signature is trusted
// only over the TLS token exchange, so the checks are claims-level).
function decodeJwt(token) {
  const parts = String(token).split(".");
  if (parts.length !== 3) return null;
  try {
    const fromB64 = (s) => {
      const pad = s.replace(/-/g, "+").replace(/_/g, "/");
      return JSON.parse(atob(pad + "=".repeat((4 - (pad.length % 4)) % 4)));
    };
    return { payload: fromB64(parts[1]) };
  } catch { return null; }
}

async function validateGoogleIdToken(idToken, accessToken, env, expectedNonce) {
  const decoded = decodeJwt(idToken);
  if (!decoded || typeof decoded.payload !== "object") return { ok: false, why: "id_token_malformed" };
  const c = decoded.payload;
  const nowSec = Math.floor(Date.now() / 1000);
  if (!(c.iss === "https://accounts.google.com" || c.iss === "accounts.google.com")) return { ok: false, why: "id_token_issuer" };
  if (c.aud !== env.GOOGLE_CLIENT_ID) return { ok: false, why: "id_token_audience" };
  if (typeof c.exp !== "number" || c.exp < nowSec - 60) return { ok: false, why: "id_token_expired" };
  if (expectedNonce && c.nonce !== expectedNonce) return { ok: false, why: "id_token_nonce" };
  if (c.at_hash) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accessToken)));
    if (b64url(digest.slice(0, 16)) !== c.at_hash) return { ok: false, why: "id_token_at_hash" };
  }
  if (typeof c.email !== "string" || !c.email || c.email_verified !== true) return { ok: false, why: "id_token_email" };
  return { ok: true, email: c.email };
}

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
    checkoutReady: ready,
    checkoutUnavailable: ready ? null : !saleGateReady ? "sales_closed" : !catalogReady ? "catalog_incomplete" : !dbBound ? "database_unavailable" : "payment_not_configured",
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
  if (path === "/api/auth/config" && request.method === "GET") {
    return json({ sign_in_ready: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) });
  }

  if (path === "/api/auth/google/start" && request.method === "GET") {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      if (wantsRedirect(request)) {
        return Response.redirect(url.origin + "/?sign_in=google_auth_not_configured", 302);
      }
      return json({ error: "google_auth_not_configured" }, 409);
    }
    const state = crypto.randomUUID();
    const nonce = crypto.randomUUID();
    const redirectTo = url.searchParams.get("redirect_to") || "/";
    const safeTo = redirectTo.startsWith("/") && !redirectTo.startsWith("//") ? redirectTo : "/";
    if (env.DB) {
      try {
        await env.DB.prepare(
          "INSERT INTO oauth_states (state, nonce, redirect_to, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)"
        ).bind(state, nonce, safeTo, nowISO(), new Date(Date.now() + 10 * 60 * 1000).toISOString()).run();
        await env.DB.prepare("DELETE FROM oauth_states WHERE expires_at < ?1").bind(nowISO()).run();
      } catch {}
    }
    const origin = publicOrigin(request, env);
    const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    auth.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
    auth.searchParams.set("redirect_uri", origin + "/api/auth/google/callback");
    auth.searchParams.set("response_type", "code");
    auth.searchParams.set("scope", "openid email profile");
    auth.searchParams.set("state", state);
    auth.searchParams.set("nonce", nonce);
    return Response.redirect(auth.toString(), 302);
  }

  if (path === "/api/auth/google/callback" && request.method === "GET") {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const origin = publicOrigin(request, env);
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.DB || !code || !state) {
      return Response.redirect(origin + "/?sign_in=failed", 302);
    }
    const row = await env.DB.prepare(
      "SELECT nonce, redirect_to FROM oauth_states WHERE state = ?1 AND expires_at > ?2"
    ).bind(state, nowISO()).first();
    await env.DB.prepare("DELETE FROM oauth_states WHERE state = ?1").bind(state).run();
    if (!row) return Response.redirect(origin + "/?sign_in=state_expired", 302);
    let tokens = null;
    try {
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: origin + "/api/auth/google/callback",
          grant_type: "authorization_code",
        }),
      });
      if (!tokenRes.ok) return Response.redirect(origin + "/?sign_in=token_exchange_failed", 302);
      tokens = await tokenRes.json();
    } catch {
      return Response.redirect(origin + "/?sign_in=token_exchange_failed", 302);
    }
    const check = validateGoogleIdToken(tokens.id_token, tokens.access_token, env.GOOGLE_CLIENT_ID, row.nonce);
    if (!check.ok) return Response.redirect(origin + "/?sign_in=failed", 302);
    const sid = crypto.randomUUID();
    const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    await env.DB.prepare(
      "INSERT INTO auth_sessions (id, user_email, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)"
    ).bind(sid, check.email, nowISO(), expires).run();
    return new Response(null, {
      status: 302,
      headers: { location: origin + row.redirect_to + "?sign_in=ok", "set-cookie": sessionCookie(sid, 30 * 24 * 3600) },
    });
  }

  if (path === "/api/auth/me" && request.method === "GET") {
    const session = await getSession(request, env);
    return json({ signed_in: Boolean(session), email: session ? session.user_email : null });
  }

  if (path === "/api/auth/logout" && request.method === "POST") {
    const sid = getCookie(request, SESSION_COOKIE);
    if (sid && env.DB) {
      await env.DB.prepare("DELETE FROM auth_sessions WHERE id = ?1").bind(sid).run();
    }
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });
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
    const secret = stripeSecret(env);
    if (!secret) return json({ error: "stripe_not_connected" }, 503);
    const session = await getSession(request, env);
    if (!session) return Response.redirect(url.origin + "/api/auth/google/start", 302);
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
      delete kept.probe; delete kept.entrance; delete kept.site_version_id;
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
  if (path === "/api/pay/checkout" && request.method === "POST") {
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
    return handlePayEvent(env, verified.event);
  }

  return json({ error: "not_found" }, 404);
}

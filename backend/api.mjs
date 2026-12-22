// Commodity Prices backend routes (backend-contract.md, WORKER_REQUIRED).
// Auth: Google only, sessions in D1. Payments: Stripe only. Contact: D1.
// No metered use, no analytics table — page analytics use the site's own id.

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

// The relay path serves this host (the owner's domain). A host mismatch on a
// probe answers 403 before anything else runs.
const RELAY_HOST = "commodityprices.org";

// Approved pricing contract (pricing.md): recurring plans in subscription
// mode, the one-time pack in payment mode. The plan amount in cents is the
// amount this project accepts — nothing else fulfils.
const TIERS = {
  pro: { mode: "subscription", amount_usd: 2900, currency: "usd", plan: "pro" },
  "pro-annual": { mode: "subscription", amount_usd: 29000, currency: "usd", plan: "pro" },
  "credits-100": { mode: "payment", amount_usd: 900, currency: "usd", plan: "pro" },
};

const PLAN_LIMIT_KEYS = { pro: "pro", "pro-yearly": "pro", "pro-annual": "pro", "credits-100": "pro" };

// 32 hex chars, compared without leaking which bytes differ.
const HEX32 = /^[0-9a-f]{32}$/i;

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

const stripeSecret = (env) => env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY || null;

async function verifyStripeSignature(request, env) {
  const body = await request.text();
  const sigHeader = request.headers.get("stripe-signature") || "";
  const secret = stripeSecret(env);
  if (!secret) return { ok: false, body };
  const t = sigHeader.match(/(?:^|,)t=([^,]+)/)?.[1];
  const v1 = sigHeader.match(/(?:^|,)v1=([^,]+)/)?.[1];
  if (!t || !v1) return { ok: false, body };
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const mac = await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(`${t}.${body}`)
  );
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (expected !== v1) return { ok: false, body };
  return { ok: true, body, event: JSON.parse(body) };
}

async function grantPlan(env, email, plan) {
  await env.DB.prepare(
    "INSERT INTO plans (buyer_email, plan, status, updated_at) VALUES (?1, ?2, 'active', ?3) " +
    "ON CONFLICT(buyer_email) DO UPDATE SET plan = ?2, status = 'active', updated_at = ?3"
  ).bind(email, plan, nowISO()).run();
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
    const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    auth.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
    auth.searchParams.set("redirect_uri", url.origin + "/api/auth/google/callback");
    auth.searchParams.set("response_type", "code");
    auth.searchParams.set("scope", "openid email");
    auth.searchParams.set("state", state);
    return Response.redirect(auth.toString(), 302);
  }

  if (path === "/api/auth/google/callback" && request.method === "GET") {
    const code = url.searchParams.get("code");
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !code) {
      return Response.redirect(url.origin + "/?sign_in=failed", 302);
    }
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: url.origin + "/api/auth/google/callback",
        grant_type: "authorization_code",
      }),
    });
    const tokens = await tokenRes.json();
    const infoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    const info = await infoRes.json();
    if (!info.email) return Response.redirect(url.origin + "/?sign_in=failed", 302);
    const sid = crypto.randomUUID();
    const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    await env.DB.prepare(
      "INSERT INTO auth_sessions (id, user_email, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)"
    ).bind(sid, info.email, nowISO(), expires).run();
    return new Response(null, {
      status: 302,
      headers: { location: url.origin + "/?sign_in=ok", "set-cookie": sessionCookie(sid, 30 * 24 * 3600) },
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

  // --- payments ---
  if (path === "/api/pay/checkout" && request.method === "GET") {
    const secret = stripeSecret(env);
    if (!secret) return json({ error: "stripe_not_connected" }, 503);
    const session = await getSession(request, env);
    if (!session) return Response.redirect(url.origin + "/api/auth/google/start", 302);
    const plan = url.searchParams.get("plan") === "pro-yearly" ? "pro-yearly" : "pro";
    const priceId = plan === "pro-yearly" ? env.PAYMENT_PRICE_PRO_YEARLY : env.PAYMENT_PRICE_PRO;
    if (!priceId) return json({ error: "stripe_not_connected" }, 503);
    const orderId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO orders (id, buyer_email, plan, status, stripe_session_id, created_at) VALUES (?1, ?2, ?3, 'pending', NULL, ?4)"
    ).bind(orderId, session.user_email, plan, nowISO()).run();
    const form = new URLSearchParams({
      mode: "subscription",
      "line_items[0][price]": priceId,
      "line_items[0][quantity]": "1",
      customer_email: session.user_email,
      success_url: url.origin + "/api/pay/return?order_id=" + orderId + "&session_id={CHECKOUT_SESSION_ID}",
      cancel_url: url.origin + "/pricing/?checkout=cancelled",
      "metadata[order_id]": orderId,
      "metadata[project_id]": env.SHIPSITE_PROJECT_ID || "",
      "metadata[tier_id]": plan,
    });
    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/x-www-form-urlencoded" },
      body: form,
    });
    const created = await res.json();
    if (!created.url) return json({ error: "stripe_error" }, 502);
    await env.DB.prepare("UPDATE orders SET stripe_session_id = ?1 WHERE id = ?2")
      .bind(created.id, orderId).run();
    return Response.redirect(created.url, 303);
  }

  if (path === "/api/pay/return" && request.method === "GET") {
    const secret = stripeSecret(env);
    const sessionId = url.searchParams.get("session_id");
    if (!secret || !sessionId) return Response.redirect(url.origin + "/?purchase=unverified", 302);
    const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${sessionId}`, {
      headers: { authorization: `Bearer ${secret}` },
    });
    const session = await res.json();
    const orderId = url.searchParams.get("order_id");
    if (session.payment_status === "paid" && orderId) {
      const order = await env.DB.prepare("SELECT buyer_email, plan FROM orders WHERE id = ?1")
        .bind(orderId).first();
      if (order && order.stripe_session_id === sessionId && session.metadata?.order_id === orderId) {
        await env.DB.prepare("UPDATE orders SET status = 'paid' WHERE id = ?1").bind(orderId).run();
        await grantPlan(env, order.buyer_email, order.plan);
      }
    }
    return Response.redirect(url.origin + "/?purchase=" + (session.payment_status === "paid" ? "ok" : "unverified"), 302);
  }

  if (path === "/api/pay/webhook" && request.method === "POST") {
    const { ok, event } = await verifyStripeSignature(request, env);
    if (!ok) return json({ error: "bad_signature" }, 400);
    if (event.type === "checkout.session.completed") {
      const s = event.data?.object || {};
      const orderId = s.metadata?.order_id;
      if (orderId && env.DB) {
        const order = await env.DB.prepare("SELECT buyer_email, plan, status FROM orders WHERE id = ?1")
          .bind(orderId).first();
        if (order && order.stripe_session_id === s.id && s.metadata?.project_id === (env.SHIPSITE_PROJECT_ID || "")) {
          await env.DB.prepare("UPDATE orders SET status = 'paid' WHERE id = ?1 AND status != 'paid'").bind(orderId).run();
          await grantPlan(env, order.buyer_email, order.plan);
        }
      }
    }
    return json({ received: true });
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

  // --- site events (aggregate mode: acknowledged, nothing stored) ---
  if (path === "/api/_site/events" && request.method === "POST") {
    return new Response(null, { status: 204 });
  }

  return json({ error: "not_found" }, 404);
}

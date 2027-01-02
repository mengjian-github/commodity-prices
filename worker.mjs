// CSP script-src (CSP_SCRIPT_SRC wrangler var):
//   unset / anything else -> no script-src of either kind (the default). The
//                            enforced header still carries base-uri,
//                            object-src, frame-src, frame-ancestors and
//                            form-action on every response.
//   "enforce"             -> script-src joins the enforced header, by an
//                            explicit per-site decision.
// The default used to be Content-Security-Policy-Report-Only with no report
// endpoint: it enforced nothing, reported nowhere, and every browser logged a
// console error about it on every page, which the QA tester reported as the
// site's defect (Mashup Creator run_0a7bd2d5-2e9-infra-qa, 2026-11-14).
// Enforcing by default is not safe yet: the sites' ad and analytics tags load
// scripts the allowlist cannot foresee, and a blocked script is a broken tool
// or lost revenue that nothing on the page reports.
// The enforce allowlist comes from dist/__shipsite/csp.json (written by the
// postbuild generate-csp-manifest.mjs): per-route sha256 hashes for inline
// scripts plus the sanctioned external script hosts, with 'wasm-unsafe-eval'
// and blob: for the in-browser tools (WebAssembly decoders, blob-URL workers
// and audio worklets). A missing manifest or an unmapped route fails open: no
// script-src is sent for that response, with a console note so the gap is
// observable.
const cspManifestCache = new WeakMap();

// The site's analytics report through its own Content-Security-Policy. A
// feature that reaches another host (sign-in, payments, a model download)
// adds that host to the header's connect-src or script-src; the measurement
// hosts stay beside it, whatever else the header names. Pitch Changer
// (2026-12-10): the build that turned sign-in on wrote `connect-src 'self'`
// plus Google's sign-in hosts, and every GA4 and Plausible hit was refused
// while the page still carried both tags. withMeasurementHosts runs on the
// final header, so the header can grow anywhere above it. A directive the
// header leaves out allows everything already; with default-src only, the
// directive is spelled out from it. Must stay a superset of what
// shared/measurement-csp.ts reads on the live page.
const MEASUREMENT_SCRIPT_HOSTS = [
  "https://www.googletagmanager.com", "https://*.googletagmanager.com",
  "https://www.google-analytics.com", "https://*.google-analytics.com",
  "https://www.clarity.ms", "https://*.clarity.ms",
  "https://static.cloudflareinsights.com",
  "https://plausible.io",
];
const MEASUREMENT_CONNECT_HOSTS = [
  ...MEASUREMENT_SCRIPT_HOSTS,
  "https://*.analytics.google.com", "https://www.google.com",
  "https://cloudflareinsights.com",
];

/** `policy` with the measurement hosts (plus `extraHosts`: the site's own Plausible and ad hosts from csp.json) in its connect-src and script-src. */
export function withMeasurementHosts(policy, extraHosts = []) {
  const parts = String(policy ?? "").split(";").map((part) => part.trim()).filter(Boolean);
  const named = (name) => parts.findIndex((part) => part.split(/\s+/)[0].toLowerCase() === name);
  const fallback = named("default-src");
  for (const [directive, hosts] of [["connect-src", MEASUREMENT_CONNECT_HOSTS], ["script-src", MEASUREMENT_SCRIPT_HOSTS]]) {
    let at = named(directive);
    if (at < 0) {
      if (fallback < 0) continue;
      parts.push(`${directive} ${parts[fallback].split(/\s+/).slice(1).join(" ")}`.trim());
      at = parts.length - 1;
    }
    const [name, ...sources] = parts[at].split(/\s+/);
    const kept = sources.filter((source) => source.toLowerCase() !== "'none'");
    const have = new Set(kept.map((source) => source.toLowerCase()));
    const added = [...hosts, ...extraHosts.filter((host) => /^https:\/\/[a-z0-9*.-]+$/i.test(String(host)))].filter((host) => !have.has(host.toLowerCase()) && have.add(host.toLowerCase()));
    if (!added.length && kept.length === sources.length) continue;
    parts[at] = [name, ...(kept.length || added.length ? [...kept, ...added] : ["'none'"])].join(" ");
  }
  return parts.join("; ");
}

function loadCspManifest(env, requestUrl) {
  let cached = cspManifestCache.get(env.ASSETS);
  if (!cached) {
    cached = env.ASSETS.fetch(new URL("/__shipsite/csp.json", requestUrl))
      .then(async (response) => {
        if (!response.ok) throw new Error(`status_${response.status}`);
        const manifest = await response.json();
        if (!manifest || typeof manifest !== "object" || typeof manifest.routes !== "object" || manifest.routes === null) {
          throw new Error("malformed_manifest");
        }
        return manifest;
      })
      .catch((error) => {
        console.warn(`csp-manifest-unavailable: withholding script-src (fail-open): ${error?.message ?? error}`);
        return null;
      });
    cspManifestCache.set(env.ASSETS, cached);
  }
  return cached;
}

// Request pathname -> manifest route key. Must stay behavior-identical to
// routeKeyForDistPath in scripts/generate-csp-manifest.mjs.
export function cspRouteKey(pathname) {
  let path = pathname;
  if (path.endsWith("/index.html")) path = path.slice(0, -"/index.html".length);
  else if (path.endsWith(".html")) path = path.slice(0, -".html".length);
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path === "" ? "/" : path;
}

// huggingface.co answers a model download whose Referer is a *.workers.dev
// page with a 404 and no CORS header, while the same request with no Referer,
// or with a custom-domain or pages.dev Referer, gets its CDN redirect and
// Access-Control-Allow-Origin (measured 2026-11-17). Under
// strict-origin-when-cross-origin every preview's on-device model failed to
// load and the tool fell back silently (Mashup Creator HTDemucs). A page on
// workers.dev (previews, dev Workers, a site with no domain yet) therefore
// sends no Referer off its own origin; a site on its own domain keeps the
// default policy, so ad networks, partners' referral reports and API keys
// restricted by referrer still see where the visitor came from. Must stay
// behavior-identical to referrerPolicyFor in worker.backend.mjs.
export function referrerPolicyFor(requestUrl) {
  let host = "";
  try { host = new URL(requestUrl).hostname.toLowerCase(); } catch { /* unparsable: strictest */ return "same-origin"; }
  return host === "workers.dev" || host.endsWith(".workers.dev") ? "same-origin" : "strict-origin-when-cross-origin";
}

// Search hygiene the asset layer leaves out (claude-seo audit of Beat Maker,
// 2026-11-18). Must stay behavior-identical to the same functions in
// worker.backend.mjs.
// - A visitor or crawler on plain http is sent to https once, permanently.
//   HSTS only works after a first https visit, and http answered 200, so
//   every page also existed at a second, insecure URL. Local hosts
//   (wrangler dev, the local stack) keep http.
export function httpsRedirectFor(requestUrl) {
  let url;
  try { url = new URL(requestUrl); } catch { return null; }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
  url.protocol = "https:";
  return url.toString();
}

// - A page or crawler request is moved with 301. Any other method (a
//   webhook or form POST sent to http) gets 308, because a 301 lets the
//   client resend it as a GET without its body.
export function httpsRedirectStatus(method) {
  return method === "GET" || method === "HEAD" ? 301 : 308;
}

// - The asset layer's trailing-slash redirect (/pricing -> /pricing/) is a
//   307, which says "temporary"; the slash URL is the canonical one for
//   good, so the redirect says so (308 keeps the method like 307 does).
export function permanentRedirectStatus(status) {
  return status === 307 ? 308 : status;
}

// - Next's hashed build output (/_next/static/), and the platform files
//   emit-static-assets.mjs names by their hash (/__shipsite/static/), never
//   change under their name, yet they were served max-age=0, so every page
//   view re-checked every script and stylesheet. Hashed files are cached for
//   a year, on a 304 too, since a revalidation answer replaces the cached
//   headers.
export function cacheControlFor(pathname, status) {
  return (status === 200 || status === 304) && (pathname.startsWith("/_next/static/") || pathname.startsWith("/__shipsite/static/")) ? "public, max-age=31536000, immutable" : null;
}

export function publicHostRedirect(request, env) {
  if (env.SHIPSITE_ENVIRONMENT !== "production" || !["GET", "HEAD"].includes(request.method)) return null;
  const url = new URL(request.url);
  let site;
  try { site = new URL(env.NEXT_PUBLIC_SITE_URL); } catch { return null; }
  if (site.protocol !== "https:" || site.port || site.pathname !== "/" || url.port || url.protocol !== "https:" ||
      !site.hostname.includes(".") || /(?:^|\.)(?:workers\.dev|pages\.dev|localhost)$/.test(site.hostname)) return null;
  const twin = site.hostname.startsWith("www.") ? site.hostname.slice(4) : "www." + site.hostname;
  if (url.hostname !== twin || !/^\/(?:[a-z0-9-]+\/)*[a-z0-9-]*$|^\/(?:robots\.txt|sitemap\.xml)$/i.test(url.pathname) ||
      /\/(?:api|auth|oauth|callback|login|logout|sign-?in|sign-?up|account|billing|checkout|pay|payment|webhook|admin)(?:\/|$)/i.test(url.pathname) ||
      /(?:^|[?&])(?:code|token|state|session_id)=/i.test(url.search)) return null;
  url.hostname = site.hostname;
  return url.href;
}

// Keep only public content-addressed styles at the edge. Never substitute a
// different version for a replay, or cache the HTML of a missing asset.
async function retainedStyle(request, response, env, ctx) {
  const url = new URL(request.url);
  if (env.SHIPSITE_ENVIRONMENT !== "production" || request.method !== "GET" || url.search ||
      request.headers.has("Authorization") || request.headers.has("Range") ||
      !/^\/(?:_next\/static\/(?:chunks|css)|__shipsite\/static)\/(?:recipe\.)?[a-z0-9_-]{8,}\.css$/i.test(url.pathname)) return response;
  try {
    const cache = globalThis.caches?.default;
    if (!cache) return response;
    if (response.status === 404) {
      const old = await cache.match(url.href);
      if (old?.status === 200 && old.headers.get("X-Shipsite-Style") === "1" && /^text\/css\b/i.test(old.headers.get("Content-Type"))) return old;
    }
    if (ctx?.waitUntil && response.status === 200 && /^text\/css\b/i.test(response.headers.get("Content-Type")) &&
        !response.headers.has("Set-Cookie") && !/private|no-store/i.test(response.headers.get("Cache-Control"))) {
      const copy = new Response(response.clone().body, { headers: {
        "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=2592000, immutable", "X-Shipsite-Style": "1",
      } });
      ctx.waitUntil(cache.put(url.href, copy).catch(() => {}));
    }
  } catch { /* Cache availability never blocks asset delivery. */ }
  return response;
}

// --- POST /api/_site/events: the site's own first-party measurement record.
// Served here in the Worker runtime, ahead of the delegated backend, so the
// route answers (2xx, or 4xx for a body it refuses — never 404) even where
// the backend or the asset layer cannot. The demonstrated loss: production
// page_view rows never persisted, so multi-day traffic produced no countable
// visits. This writer keeps the plan's rules:
//   - ids "evt_" + 16 lowercase hex; server-only names (checkout_started,
//     purchase, refund, paid_task, …) are refused with 400 and store nothing.
//     Only the Worker's own code writes those, with "evs_" ids and the
//     trusted deployment marker — a browser claim never labels them.
//   - probes: every event carrying x-shipsite-probe / x-shipsite-qa-visit
//     (or probe-shaped props) is stored with props.probe=1. Probe traffic is
//     a local check only; nothing here is ever sent to production.
//   - first-party markers: a validated site_version_id (ver_…) from the
//     deployed build is preserved; a browser-supplied site_commit_sha is
//     never trusted — only the trusted deployment commit (env.
//     SHIPSITE_EVENT_VERSION, 40-hex lowercase) may label an event, and only
//     when this deployment carries one. Never inferred from time, branch or
//     request.
//   - props are sanitized to a few short scalars: no raw URLs, query strings
//     or visitor identifiers; only validated utm_source/utm_medium/
//     utm_campaign/utm_content survive from the address.
//   - entrance stays exactly what the kit's page_view computed (the first
//     external/direct landing); reload, back/forward and internal navigation
//     arrive without it and are stored without it.
//   - sid is stored exactly as the page sent it (16 hex), which the
//     aggregate mode never sends; consent and DNT/GPC remain the kit's
//     decisions.
//   - every row is inserted before the acknowledgement answers.
const EVENT_NAME_RE = /^[a-z][a-z0-9_]{1,39}$/;
const SERVER_ONLY_EVENT_NAMES = new Set([
  "checkout_started", "checkout_completed", "checkout_expired", "checkout_error",
  "payment_failed", "purchase", "refund", "paid_task",
]);
const EVENT_SID_RE = /^[0-9a-f]{16}$/;
const EVENT_VERSION_RE = /^ver_[a-zA-Z0-9_.-]{1,124}$/;
const EVENT_COMMIT_RE = /^[0-9a-f]{40}$/;
const EVENT_PROP_RE = /^[a-z][a-z0-9_]{0,39}$/;
const EVENT_IDENTIFIER_KEYS = /^(?:sid|shipsite_sid|session_?id|attempt_?id|ref|sfr|shipsite_ref|email|mail|user_?id|account|ip|landing|landing_path|url|href|referrer_url|raw_query|query|checkout_reference)$/i;

function eventJson(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...extra },
  });
}

function eventHex(bytes) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// The trusted deployment commit, or "" when this deployment carries none.
function trustedEventCommit(env) {
  const value = String(env?.SHIPSITE_EVENT_VERSION || "").trim().toLowerCase();
  return EVENT_COMMIT_RE.test(value) ? value : "";
}

const eventMarked = (value) => value === 1 || value === true || (typeof value === "string" && /^(1|true)$/i.test(String(value).trim()));

function sanitizeEventProps(raw, env, probeForced) {
  const props = {};
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  for (const [key, value] of Object.entries(source)) {
    if (!EVENT_PROP_RE.test(key) || EVENT_IDENTIFIER_KEYS.test(key)) continue;
    if (key === "site_commit_sha") continue; // first-party marker: set below or not at all
    if (key === "site_version_id") {
      if (typeof value === "string" && EVENT_VERSION_RE.test(value)) props[key] = value.slice(0, 128);
      continue;
    }
    if (key === "probe") continue; // normalized below
    if (key.startsWith("utm_")) {
      if (typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value) && !/[?&#]/.test(value)) props[key] = value.toLowerCase();
      continue;
    }
    if (typeof value === "number" && Number.isFinite(value)) { props[key] = value; continue; }
    if (typeof value === "boolean") { props[key] = value; continue; }
    if (typeof value === "string" && value.length <= 80 && !value.includes("://") && !/[?&#]/.test(value)) props[key] = value;
  }
  const entrance = eventMarked(source.entrance);
  if (entrance) props.entrance = true;
  props.probe = probeForced || eventMarked(source.probe) || eventMarked(source.synthetic)
    || eventMarked(source.is_test) || eventMarked(source.qa_probe) ? 1 : 0;
  const commit = trustedEventCommit(env);
  if (commit) props.site_commit_sha = commit;
  return { props, probe: props.probe, entrance: entrance ? 1 : 0 };
}

// Rate limit the QA visitor header (per plan): at most 120 posts per hour
// per qa-visit id. Real visitors carry no such header and are never limited.
const qaEventWindow = new Map();
function qaVisitLimited(key) {
  const now = Date.now();
  const recent = (qaEventWindow.get(key) || []).filter((t) => now - t < 3600_000);
  if (recent.length >= 120) { qaEventWindow.set(key, recent); return true; }
  recent.push(now);
  qaEventWindow.set(key, recent);
  return false;
}

async function handleSiteEvents(request, env) {
  let pathname = "/";
  try { pathname = new URL(request.url).pathname; } catch { return null; }
  if (pathname.replace(/\/+$/, "") !== "/api/_site/events") return null;
  if (request.method !== "POST") return eventJson({ error: "method_not_allowed" }, 405, { Allow: "POST" });
  const qaVisit = String(request.headers.get("x-shipsite-qa-visit") || "").trim();
  if (qaVisit && qaVisitLimited(qaVisit.slice(0, 64))) return eventJson({ error: "rate_limited" }, 429);
  let payload;
  try { payload = await request.json(); }
  catch { return new Response(null, { status: 204 }); }
  const probeHeader = eventMarked(String(request.headers.get("x-shipsite-probe") || "").trim());
  const events = Array.isArray(payload?.events) ? payload.events : [payload];
  const rows = [];
  for (const event of events) {
    const name = typeof event?.name === "string" ? event.name.trim().slice(0, 64) : "";
    if (!EVENT_NAME_RE.test(name)) return eventJson({ error: "bad_name" }, 400);
    if (SERVER_ONLY_EVENT_NAMES.has(name) || name.startsWith("server_")) return eventJson({ error: "server_only_event" }, 400);
    if (event?.mode === "none" || event?.props?.mode === "none") continue;
    const { props, probe, entrance } = sanitizeEventProps(event?.props, env, probeHeader);
    rows.push({
      id: "evt_" + eventHex(8),
      name,
      page_path: typeof event?.path === "string" ? (event.path.split(/[?#]/)[0] || "/").slice(0, 300) : null,
      sid: typeof event?.sid === "string" && EVENT_SID_RE.test(event.sid) ? event.sid : null,
      props_json: JSON.stringify(props).slice(0, 2000),
      site_version_id: typeof props.site_version_id === "string" ? props.site_version_id : null,
      probe,
      entrance,
      created_at: new Date().toISOString(),
    });
  }
  if (!env.DB) return eventJson({ error: "database_unavailable" }, 503);
  let stored = 0;
  for (const row of rows) {
    try {
      await env.DB.prepare(
        "INSERT INTO shipsite_events (id, name, page_path, sid, props_json, site_version_id, probe, entrance, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)"
      ).bind(row.id, row.name, row.page_path, row.sid, row.props_json, row.site_version_id, row.probe, row.entrance, row.created_at).run();
      stored += 1;
    } catch (error) {
      console.error("shipsite_events insert refused", error?.message ?? error);
    }
  }
  return eventJson({ ok: stored === rows.length, stored });
}

import { handleApi } from "./backend/api.mjs";
import { handleShipsiteAuth } from "./lib/shipsite-auth.mjs";
import { handleShipsiteRelay } from "./lib/shipsite-relay.mjs";
import { fulfillStripeEvent } from "./backend/_relay.mjs";

export default {
  async fetch(request, env, ctx) {
    const authResponse = await handleShipsiteAuth(request, env, { projectId: env.SHIPSITE_PROJECT_ID });
    if (authResponse) return authResponse;

    const relayResponse = await handleShipsiteRelay(request, env, { projectId: env.SHIPSITE_PROJECT_ID, fulfill: (event, e) => fulfillStripeEvent(event, e) });
    if (relayResponse) return relayResponse;

    // The sign-in config must answer sensibly even where the sign-in bridge
    // is not bound: the page's account area reads sign_in_ready from it to
    // decide whether its sign-in control links anywhere. A 404 here left the
    // control guessing; answer not-ready instead.
    const authPath = new URL(request.url).pathname;
    if (authPath === "/api/auth/config" && request.method === "GET") {
      return new Response(JSON.stringify({ sign_in_ready: false }), { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }

    const eventsResponse = await handleSiteEvents(request, env);
    if (eventsResponse) return eventsResponse;

    const apiResponse = await handleApi(request, env, ctx);
    if (apiResponse) return apiResponse;

    const secureUrl = httpsRedirectFor(request.url);
    if (secureUrl) return new Response(null, { status: httpsRedirectStatus(request.method), headers: { Location: secureUrl, "Cache-Control": "public, max-age=3600" } });
    const canonical = publicHostRedirect(request, env);
    if (canonical) return Response.redirect(canonical, 308);
    const response = await retainedStyle(request, await env.ASSETS.fetch(request), env, ctx);
    const headers = new Headers(response.headers);
    const cacheControl = cacheControlFor(new URL(request.url).pathname, response.status);
    if (cacheControl) headers.set("Cache-Control", cacheControl);
    // The assets layer answers a miss (404) with no Content-Type header at
    // all. Paired with the nosniff header this worker always sets, firefox
    // reports any such script/style miss as `blocked due to MIME type ("")
    // mismatch` — which reads like a serving bug and buried a propagation
    // 404 behind a MIME mystery (run_2873ca24-9c0-infra, 2026-08-12). A body
    // without a declared type is served as plain text, so the block message
    // names an honest type and the 404 stays diagnosable as a 404.
    if (!headers.has("Content-Type")) headers.set("Content-Type", "text/plain; charset=utf-8");
    const preview = env.SHIPSITE_ENVIRONMENT === "preview";
    headers.set("Content-Security-Policy", `base-uri 'self'; object-src 'none'; frame-src 'self' https://www.youtube-nocookie.com; frame-ancestors ${preview ? "https://shipsite.ai https://www.shipsite.ai" : "'none'"}; form-action 'self' https://accounts.google.com https://connect.stripe.com`);
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    headers.set("X-Content-Type-Options", "nosniff");
    if (!preview) headers.set("X-Frame-Options", "DENY");
    else headers.delete("X-Frame-Options");
    headers.set("Referrer-Policy", referrerPolicyFor(request.url));
    headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
    if (env.CF_VERSION_METADATA?.id) headers.set("X-Shipsite-Worker-Version", env.CF_VERSION_METADATA.id);
    const enforceScriptSrc = String(env.CSP_SCRIPT_SRC ?? "").toLowerCase() === "enforce";
    if (enforceScriptSrc && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      // Unknown paths serve the exported 404 page, so its hashes are the
      // right ones for every 404 response regardless of the requested path.
      const routeKey = response.status === 404 ? "/404" : cspRouteKey(new URL(request.url).pathname);
      const hashes = manifest?.routes?.[routeKey];
      if (Array.isArray(hashes)) {
        const hosts = Array.isArray(manifest.hosts) ? manifest.hosts : [];
        const scriptSrc = ["script-src 'self' 'wasm-unsafe-eval' blob:", ...hosts, ...hashes.map((hash) => `'${hash}'`)].join(" ");
        headers.set("Content-Security-Policy", `${headers.get("Content-Security-Policy")}; ${scriptSrc}; worker-src 'self' blob:`);
      } else if (manifest) {
        console.warn(`csp-route-unmapped:${routeKey} — withholding script-src (fail-open)`);
      }
    }
    const policy = headers.get("Content-Security-Policy") ?? "";
    if (/(^|;)\s*(connect-src|script-src|default-src)\s/i.test(policy) && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      headers.set("Content-Security-Policy", withMeasurementHosts(policy, Array.isArray(manifest?.hosts) ? manifest.hosts : []));
    }
    const status = permanentRedirectStatus(response.status);
    return new Response(response.body, { status, statusText: status === response.status ? response.statusText : "Permanent Redirect", headers });
  },
};

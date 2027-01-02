// Isolated test for POST /api/_site/events: no production, no preview Worker,
// no test purchase. A permitted page_view persists exactly once to the local
// shipsite_events before the route acknowledges; every rejected payload
// persists nothing.
//
// The test reads the Worker's own record straight from local D1
// (npx wrangler d1 execute DB --local --env preview --command <select>), so
// no HTTP reader is left in the Worker and a deploy can never expose one.
//
// Run:  node scripts/test-events-route.mjs
// Needs: `npx wrangler dev --env preview --port 8799` with the local D1.

import { spawnSync } from "node:child_process";

const BASE = process.env.EVENTS_TEST_BASE || "http://127.0.0.1:8799";
const DB = process.env.EVENTS_TEST_DB || "DB";
const ENV = process.env.EVENTS_TEST_D1_ENV || "preview";

let failures = 0;
function ok(cond, label, detail) {
  if (cond) console.log("  pass: " + label);
  else { failures += 1; console.error("  FAIL: " + label + (detail ? " — " + detail : "")); }
}

async function post(body) {
  const res = await fetch(BASE + "/api/_site/events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  let parsed = null;
  try { parsed = await res.json(); } catch { /* empty body */ }
  return { status: res.status, body: parsed };
}

// Every row this test's own delivery wrote, read from local D1 since `since`.
async function rowsSince(since) {
  const query =
    "SELECT id, name, page_path, sid, site_version_id, probe, entrance, props_json, created_at " +
    `FROM shipsite_events WHERE created_at >= '${since}' ORDER BY created_at`;
  const out = spawnSync(
    "npx",
    ["wrangler", "d1", "execute", DB, "--local", "--env", ENV, "--command", query, "--json"],
    { encoding: "utf8", timeout: 120_000 },
  );
  if (out.status !== 0) throw new Error(`d1 read failed: ${(out.stderr || out.stdout || "").slice(0, 400)}`);
  const result = JSON.parse(out.stdout);
  return (result[0]?.results || []).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
}

async function main() {
  const marker1 = new Date().toISOString();

  console.log("1. a permitted page_view persists once");
  const first = await post({
    events: [{
      name: "page_view",
      path: "/",
      at: marker1,
      props: { section: "hero", probe: 0, entrance: 1, site_version_id: "ver_testisolated00000000" },
      sid: "a1b2c3d4e5f60718",
    }],
  });
  ok(first.status === 200, `200 acknowledged (got ${first.status})`, JSON.stringify(first.body));
  ok(first.body && first.body.stored === 1, "acknowledges stored=1", JSON.stringify(first.body));
  let rows = await rowsSince(marker1);
  let pageViews = rows.filter((r) => r.name === "page_view");
  ok(pageViews.length === 1, `exactly one page_view row (got ${pageViews.length})`, JSON.stringify(rows.map((r) => r.name)));
  if (pageViews[0]) {
    const row = pageViews[0];
    ok(String(row.id).startsWith("evt_"), "id uses evt_ prefix", String(row.id));
    ok(row.site_version_id === "ver_testisolated00000000", "site_version_id retained", String(row.site_version_id));
    ok(Number(row.probe) === 0, "probe retained", String(row.probe));
    ok(Number(row.entrance) === 1, "entrance retained", String(row.entrance));
    ok(row.page_path === "/", "page_path retained", String(row.page_path));
    ok(row.sid === "a1b2c3d4e5f60718", "sid kept exactly as the page sent it", String(row.sid));
    const storedProps = JSON.parse(String(row.props_json || "{}"));
    ok(storedProps.site_version_id === "ver_testisolated00000000", "site_version_id preserved in props_json", String(row.props_json));
    ok(storedProps.entrance === 1, "entrance preserved in props_json", String(row.props_json));
    ok("probe" in storedProps, "probe preserved in props_json", String(row.props_json));
  }

  console.log("1b. first-party markers: probe header, forged commit, utm hygiene");
  const marker1b = new Date().toISOString();
  const hdr = await fetch(BASE + "/api/_site/events", {
    method: "POST",
    headers: { "content-type": "application/json", "x-shipsite-probe": "1" },
    body: JSON.stringify({
      name: "page_view",
      path: "/?utm_source=chatgpt.com&utm_medium=referral",
      at: marker1b,
      props: {
        site_commit_sha: "f".repeat(40),
        utm_source: "ChatGPT.com", utm_medium: "referral", utm_campaign: "launch",
        utm_content: "bl_0123abcd-456",
        landing: "https://elsewhere.example/x?q=1", url: "https://evil.example", email: "a@b.c",
      },
    }),
  });
  ok(hdr.status === 200, `probe-header POST answers 200 (got ${hdr.status})`);
  rows = await rowsSince(marker1b);
  const probeRow = [...rows].reverse().find((r) => r.name === "page_view" && Number(r.probe) === 1);
  ok(!!probeRow, "header-marked probe stored with probe=1");
  if (probeRow) {
    const p = JSON.parse(String(probeRow.props_json || "{}"));
    ok(!("site_commit_sha" in p), "forged browser site_commit_sha dropped (no trusted deployment commit locally)", probeRow.props_json);
    ok(p.site_version_id === undefined, "no site_version_id invented", probeRow.props_json);
    ok(p.utm_source === "chatgpt.com" && p.utm_medium === "referral" && p.utm_campaign === "launch" && p.utm_content === "bl_0123abcd-456",
      "validated utm trio + placement utm_content survive", probeRow.props_json);
    ok(!("landing" in p) && !("url" in p) && !("email" in p), "raw URLs, query strings and identifiers dropped", probeRow.props_json);
    ok(Number(probeRow.entrance) === 0, "no entrance invented on a probe", String(probeRow.entrance));
  }

  console.log("2. server-only names are rejected and persist nothing");
  for (const name of ["checkout_started", "checkout_completed", "purchase", "refund", "paid_task", "server_page_view"]) {
    const res = await post({ events: [{ name, path: "/", at: new Date().toISOString() }] });
    ok(res.status === 400, `${name} → 400 (got ${res.status})`);
  }

  console.log("3. malformed and non-measured payloads persist nothing");
  const badName = await post({ events: [{ name: "Page View!", path: "/", at: new Date().toISOString() }] });
  ok(badName.status === 400, `bad name → 400 (got ${badName.status})`);
  const noDb = await post({ events: [{ name: "cta_click", path: "/", at: new Date().toISOString(), props: { mode: "none" } }] });
  ok(noDb.status === 200, `mode none → 200 (got ${noDb.status})`);
  const notJson = await post("{oops");
  ok(notJson.status === 400 || notJson.status === 204, `unparseable body → 400/204 (got ${notJson.status})`);

  const marker3 = new Date().toISOString();
  const finalRows = await rowsSince(marker3);
  const rejected = finalRows.filter((r) => r.name !== "page_view");
  ok(rejected.length === 0, "no rejected payload persisted", JSON.stringify(rejected.map((r) => r.name)));
  ok(finalRows.filter((r) => r.name === "page_view").length === 1,
    "exactly one row from this test, the permitted page_view",
    JSON.stringify(finalRows.map((r) => r.name)));

  console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => { console.error(error); process.exit(1); });

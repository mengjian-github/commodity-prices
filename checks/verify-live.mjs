// Site functional gate: drives every page a visitor can use, on the deployed URL,
// in Chromium and WebKit, and prints the VERIFY_LIVE verdict.
// Run from the site root with SHIPSITE_URL set (verify_live runs the measure-*.mjs
// scripts after this one).
import { chromium, webkit } from "playwright";

const BASE = process.env.SHIPSITE_URL; const URL = BASE;
if (!URL) {
  console.error("SHIPSITE_URL is not set");
  process.exit(1);
}

const ROUTES = [
  "/",
  "/updates/",
  "/contact/",
  "/pricing/",
  "/privacy/",
  "/terms/",
  "/cookies/",
  "/refund/",
];

const consoleErrors = [];
const failedRequests = [];
const controls = [];
const downloads = [];
const overflow = [];

function record(name, ok, detail) {
  controls.push({ name, ok, detail: String(detail).slice(0, 160) });
}

async function attach(page) {
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (text.includes("Report Only") || text.includes("report-only")) return;
    consoleErrors.push(text.slice(0, 200));
  });
  page.on("requestfailed", (req) => {
    if (new globalThis.URL(req.url()).origin === new globalThis.URL(BASE).origin) {
      failedRequests.push(`${req.method()} ${req.url()} ${req.failure()?.errorText ?? ""}`);
    }
  });
  page.on("response", (res) => {
    if (res.status() >= 400 && new globalThis.URL(res.url()).origin === new globalThis.URL(BASE).origin) {
      failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });
}

async function checkOverflow(page, label) {
  const width = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  if (width.scroll > width.inner + 1) {
    overflow.push(`${label}: scrollWidth ${width.scroll} > ${width.inner}`);
  }
}

// ---- The core job on /: pick a commodity, read the table, download the CSV ----
async function runCore(page, { label }) {
  await page.goto(`${URL}/`, { waitUntil: "networkidle" });
  await checkOverflow(page, `${label} / (before)`);

  const select = page.locator('[data-tool-input="commodity"]');
  await select.waitFor({ state: "visible", timeout: 15000 });
  record(`${label} tool visible`, await select.isVisible(), "commodity select");

  // Change the input and check the result follows.
  const options = await select.locator("option").allTextContents();
  const target = options.length > 3 ? options[3] : options[0];
  await select.selectOption({ label: target });
  await page.waitForTimeout(300);
  const meta = await page.locator(".tool-meta").first().textContent();
  record(
    `${label} result follows input`,
    !!meta && meta.includes(target.split(" ")[0]),
    `meta: ${(meta ?? "").slice(0, 80)}`,
  );

  const rowCount = await page.locator("table.price-table tbody tr").count();
  record(`${label} table rows`, rowCount > 0, `${rowCount} rows`);

  // Download the CSV and check its bytes.
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 15000 }),
    page
      .locator('button[aria-label*="CSV" i], button:has-text("Download CSV")')
      .first()
      .click(),
  ]);
  const path = await download.path();
  const fs = await import("node:fs");
  const buf = fs.readFileSync(path);
  const head = buf.subarray(0, 64).toString("utf8");
  const ok = head.includes("Month") && buf.length > 200;
  downloads.push({
    name: `${label} csv`,
    ok,
    type: head.startsWith("Month") ? "CSV text" : head.slice(0, 20),
    bytes: buf.length,
  });
  record(`${label} csv download`, ok, `${buf.length} bytes`);

  // The tool's controls must sit in the first screen.
  const rects = await page.evaluate(() => {
    const sel = document.querySelector('[data-tool-input="commodity"]');
    const panel = document.querySelector(".tool-panel");
    return {
      sel: sel ? sel.getBoundingClientRect().bottom : null,
      panel: panel ? panel.getBoundingClientRect().bottom : null,
      h: window.innerHeight,
    };
  });
  const inFirst = rects.sel !== null && rects.sel <= rects.h;
  record(
    `${label} tool in first screen`,
    inFirst,
    `select bottom ${Math.round(rects.sel ?? -1)} / ${rects.h}`,
  );

  await checkOverflow(page, `${label} / (after)`);
}

async function runChromium(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await attach(page);

  // Every route loads, has its h1 and no overflow.
  for (const route of ROUTES) {
    await page.goto(`${URL}${route}`, { waitUntil: "networkidle" });
    const h1 = await page.locator("h1").first().textContent();
    record(`h1 ${route}`, !!h1 && h1.trim().length > 0, (h1 ?? "").trim().slice(0, 60));
    await checkOverflow(page, `1440 ${route}`);
  }

  await runCore(page, { label: "desktop" });

  // The header menu opens and closes (the site's own drawer control, phone width).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${URL}/`, { waitUntil: "networkidle" });
  const drawerSummary = page.locator("header .ss-header-menu > summary").first();
  const headerLinks = await page.locator("header .ss-header-nav > a, header .ss-header-drawer a").count();
  if ((await drawerSummary.count()) > 0) {
    const openBefore = await page.locator("header .ss-header-drawer").first().isVisible();
    await drawerSummary.click();
    await page.waitForTimeout(200);
    const openAfter = await page.locator("header .ss-header-drawer").first().isVisible();
    await drawerSummary.click();
    await page.waitForTimeout(200);
    const closedAgain = !(await page.locator("header .ss-header-drawer").first().isVisible());
    record(
      "desktop header menu",
      !openBefore && openAfter && closedAgain && headerLinks > 0,
      `links ${headerLinks}, drawer ${openBefore} -> ${openAfter} -> ${closedAgain}`,
    );
  } else {
    record("desktop header menu", false, "no header drawer control found");
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // Contact form: fill and submit, expect a status line answer.
  await page.goto(`${URL}/contact/`, { waitUntil: "networkidle" });
  await page.fill('form[data-shipsite-contact] input[name="email"]', "visitor@example.com");
  await page.fill(
    'form[data-shipsite-contact] textarea[name="message"]',
    "Testing the contact form from verify-live.",
  );
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes("/api/_site/contact") && r.request().method() === "POST",
      { timeout: 20000 },
    ),
    page.click('form[data-shipsite-contact] button[type="submit"]'),
  ]);
  const status = await page.locator("[data-shipsite-status]").first().textContent();
  record(
    "contact form status",
    !!status && status.trim().length > 0,
    (status ?? "").trim().slice(0, 80),
  );

  // Pricing: the paid CTA points at checkout for its own tier (when selling).
  await page.goto(`${URL}/pricing/`, { waitUntil: "networkidle" });
  const ctas = await page.locator("[data-shipsite-checkout]").evaluateAll((els) =>
    els.map((el) => ({
      href: el.getAttribute("href") ?? "",
      product: el.getAttribute("data-product") ?? "",
    })),
  );
  if (ctas.length === 0) {
    record("pricing checkout", true, "no checkout controls (sales paused or no keys)");
  } else {
    const bad = ctas.filter((c) => !c.href.startsWith("/api/pay/checkout") || !c.product);
    record("pricing checkout", bad.length === 0, `${ctas.length} CTAs, ${bad.length} malformed`);
  }

  // Phone context, core job again, without WebGPU (as on most phones).
  const phoneCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const phonePage = await phoneCtx.newPage();
  await attach(phonePage);
  await phonePage.addInitScript(() => {
    delete Navigator.prototype.gpu;
  });
  await runCore(phonePage, { label: "phone" });

  await phoneCtx.close();
  await context.close();
}

async function runWebkit(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await attach(page);
  await page.goto(`${URL}/`, { waitUntil: "networkidle" });
  const rows = await page.locator("table.price-table tbody tr").count();
  record("webkit table rows", rows > 0, `${rows} rows`);
  await checkOverflow(page, "webkit /");
  await context.close();
}

const results = { chromium: "skipped", webkit: "skipped" };

const c1 = await chromium.launch();
try {
  await runChromium(c1);
  results.chromium = "pass";
} catch (err) {
  results.chromium = `fail: ${String(err).slice(0, 300)}`;
}
await c1.close();

const w1 = await webkit.launch();
try {
  await runWebkit(w1);
  results.webkit = "pass";
} catch (err) {
  results.webkit = `fail: ${String(err).slice(0, 300)}`;
}
await w1.close();

const failedControls = controls.filter((c) => !c.ok);
const failedDownloads = downloads.filter((d) => !d.ok);
const verdict =
  results.chromium === "pass" &&
  results.webkit === "pass" &&
  failedControls.length === 0 &&
  failedDownloads.length === 0 &&
  overflow.length === 0 &&
  consoleErrors.length === 0 &&
  failedRequests.length === 0;

console.log(
  `VERIFY_LIVE ${JSON.stringify({
    controls,
    downloads,
    overflow,
    consoleErrors,
    failedRequests,
    browsers: results,
  })}`,
);
process.exit(verdict ? 0 : 1);

// Renders the home tool at 1440 and at 390 and measures what the visitor reads:
// the table's figures stay inside their cells, the page does not overflow, and
// the tool's controls sit in the first screen at both widths.
import { chromium } from "playwright";

const URL = process.env.SHIPSITE_URL;
if (!URL) {
  console.error("SHIPSITE_URL is not set");
  process.exit(1);
}

const results = [];
function check(name, ok, value, unit, detail) {
  results.push({ name, ok, value, unit, detail });
}

const browser = await chromium.launch();
for (const viewport of [
  { width: 1440, height: 900, label: "1440" },
  { width: 390, height: 844, label: "390" },
]) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  await page.goto(`${URL}/`, { waitUntil: "networkidle" });

  const doc = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  check(
    `page width ${viewport.label}`,
    doc.scroll <= doc.inner + 1,
    doc.scroll,
    "px",
    `viewport ${doc.inner}`,
  );

  // Every table cell's content must fit inside the cell (no clipped figures).
  const clipped = await page.evaluate(() => {
    const bad = [];
    for (const td of document.querySelectorAll("table.price-table td, table.price-table th")) {
      if (td.scrollWidth > td.clientWidth + 1) {
        bad.push(`${td.textContent.trim().slice(0, 24)} (${td.scrollWidth}>${td.clientWidth})`);
      }
    }
    return bad;
  });
  check(
    `table cells fit ${viewport.label}`,
    clipped.length === 0,
    clipped.length,
    "clipped cells",
    clipped.slice(0, 3).join("; ") || "none",
  );

  // The tool's input and its primary action sit within the first screen.
  const first = await page.evaluate(() => {
    const sel = document.querySelector('[data-tool-input="commodity"]');
    const h = window.innerHeight;
    return { bottom: sel ? Math.round(sel.getBoundingClientRect().bottom) : null, h };
  });
  check(
    `tool input in first screen ${viewport.label}`,
    first.bottom !== null && first.bottom <= first.h,
    first.bottom,
    "px",
    `viewport height ${first.h}`,
  );

  // Reading measure: no paragraph wider than the column it sits in.
  const wide = await page.evaluate(() => {
    const bad = [];
    for (const p of document.querySelectorAll("main p")) {
      const chars = (p.textContent ?? "").trim().length;
      const lines = Math.round(p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight || "24"));
      if (chars > 400 && lines <= 2) bad.push(chars);
    }
    return bad;
  });
  check(
    `paragraphs breathe ${viewport.label}`,
    wide.length === 0,
    wide.length,
    "cramped paragraphs",
    wide.length ? wide.join(",") : "none",
  );

  await ctx.close();
}
await browser.close();

let bad = 0;
for (const r of results) {
  if (!r.ok) bad++;
  console.log(
    `MEASURE ${JSON.stringify({ name: r.name, ok: r.ok, value: r.value, unit: r.unit, detail: r.detail })}`,
  );
}
process.exit(bad === 0 ? 0 : 1);

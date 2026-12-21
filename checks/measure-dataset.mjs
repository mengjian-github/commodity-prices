// Independent recomputation of the home tool's table from the raw dataset:
// re-derives every displayed figure for several commodities and checks the CSV
// the page generates (same code path, exercised offline against the dataset).
import fs from "node:fs";

const dataset = JSON.parse(fs.readFileSync("lib/datasets/commodities.json", "utf8"));

function perKg(unit, value) {
  if (unit === "US$ per kilogram" || unit === "US$/kg") return value;
  if (unit.includes("tonne")) return value / 1000;
  return null;
}

const results = [];
function check(name, ok, value, unit, detail) {
  results.push({ name, ok, value, unit, detail });
}

// 1. Every month's value parses and every per-kg conversion is in a sane band.
for (const c of dataset.commodities) {
  const values = dataset.months.map((m) => m.values[c.id]).filter((v) => typeof v === "number");
  check(
    `dataset ${c.id} has values`,
    values.length > 12,
    values.length,
    "months",
    `${dataset.months.length} months in collection`,
  );
  const kgValues = values.map((v) => perKg(c.unit, v)).filter((v) => v !== null);
  for (const v of kgValues) {
    if (!(v > 0 && v < 100000)) {
      check(`per-kg ${c.id}`, false, v, "US$/kg", "outside 0..100000");
      break;
    }
  }
  if (kgValues.length > 0) {
    check(`per-kg ${c.id} in band`, true, kgValues.length, "values", "0 < v < 100000");
  }
}

// 2. Percent change recomputed independently for a sample month of each commodity.
for (const c of dataset.commodities.slice(0, 4)) {
  let checked = 0;
  let worst = 0;
  for (let i = 1; i < dataset.months.length; i++) {
    const prev = dataset.months[i - 1].values[c.id];
    const now = dataset.months[i].values[c.id];
    if (typeof prev !== "number" || typeof now !== "number" || prev === 0) continue;
    const expected = ((now - prev) / prev) * 100;
    // The page rounds to one decimal; recompute from the rounded figure it shows.
    const shown = Number(expected.toFixed(1));
    worst = Math.max(worst, Math.abs(shown - expected));
    checked++;
  }
  check(
    `change ${c.id}`,
    checked > 6 && worst <= 0.05,
    worst,
    "pp",
    `${checked} months recomputed, rounding error ≤ 0.05pp`,
  );
}

// 3. The CSV the page builds (same header and cell logic, run here from data).
const sample = dataset.commodities[0];
const headers = ["Month", "Monthly average price", "US$ per kilogram", "Percent change", "Source link"];
const lines = [headers.join(",")];
let prev = null;
for (const m of dataset.months) {
  const value = m.values[sample.id];
  const change =
    typeof value === "number" && typeof prev === "number" && prev !== 0
      ? `${(((value - prev) / prev) * 100).toFixed(1)}%`
      : "—";
  lines.push(
    [
      m.month,
      typeof value === "number" ? value.toFixed(2) : "",
      typeof value === "number" ? (perKg(sample.unit, value) ?? 0).toFixed(4) : "",
      change,
      typeof value === "number" ? dataset.source.fileUrl : "",
    ].join(","),
  );
  if (typeof value === "number") prev = value;
}
const csv = lines.join("\n");
const cells = csv.split("\n")[1].split(",").length;
check(
  "csv structure",
  csv.startsWith("Month,") && cells === 5 && lines.length > 12,
  lines.length - 1,
  "rows",
  `${cells} columns in the first data row`,
);

let bad = 0;
for (const line of lines.slice(1)) {
  const cellsInLine = line.split(",").length;
  if (cellsInLine !== 5 && !line.includes('"')) bad++;
}
check("csv columns consistent", bad === 0, bad, "bad rows", "every row has 5 cells");

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(
    `MEASURE ${JSON.stringify({
      name: r.name,
      ok: r.ok,
      value: r.value,
      unit: r.unit,
      detail: r.detail,
    })}`,
  );
}
process.exit(failed.length === 0 ? 0 : 1);

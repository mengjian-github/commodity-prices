"use client";

import { useMemo, useState } from "react";

import dataset from "../../lib/datasets/commodities.json";
import type { PageContent, PageTable } from "../../lib/content";
import { ContentPage } from "./ContentPage";
import type { NativeRouteProps } from "./registry";

type DatasetShape = {
  source: { name: string; fileUrl: string; release: string };
  months: { month: string; values: Record<string, number | undefined> }[];
};

const data = dataset as unknown as DatasetShape;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function monthLabel(code: string): string {
  const m = /^(\d{4})M(\d{2})$/.exec(code);
  if (!m) return code;
  const idx = Number(m[2]) - 1;
  return `${MONTHS[idx] ?? code} ${m[1]}`;
}

function fmt(value: number, digits: number): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Editable copy of the worked example: Nov 2025 vs Nov 2026, recalculated as the visitor types. */
function WorkedExample() {
  const [earlier, setEarlier] = useState("9.05");
  const [later, setLater] = useState("7.05");
  const earlierNum = Number(earlier);
  const laterNum = Number(later);
  const valid =
    earlier.trim() !== "" &&
    later.trim() !== "" &&
    Number.isFinite(earlierNum) &&
    Number.isFinite(laterNum) &&
    earlierNum !== 0;
  const diff = valid ? laterNum - earlierNum : null;
  const pct = valid ? ((laterNum - earlierNum) / earlierNum) * 100 : null;
  const tonne = valid ? laterNum * 1000 : null;
  const signed = (value: number, digits: number) => (value > 0 ? "+" : value < 0 ? "-" : "") + fmt(Math.abs(value), digits);
  return (
    <div className="convert-panel" data-worked-example="true">
      <div className="convert-row">
        <label htmlFor="we-earlier">November 2025 average (US$/kg)</label>
        <input id="we-earlier" type="number" step="0.01" min="0" value={earlier} onChange={(e) => setEarlier(e.target.value)} />
      </div>
      <div className="convert-row">
        <label htmlFor="we-later">November 2026 average (US$/kg)</label>
        <input id="we-later" type="number" step="0.01" min="0" value={later} onChange={(e) => setLater(e.target.value)} />
      </div>
      <div className="convert-result" data-coffee-example="true" role="status" aria-live="polite">
        {valid ? (
          <>
            <p>
              Difference: <strong>{signed(diff!, 2)} US$/kg</strong>
            </p>
            <p>
              Change: <strong>{signed(pct!, 2)}%</strong>
            </p>
            <p>
              1 metric tonne at the November 2026 average: <strong>US${fmt(tonne!, 0)}</strong>
            </p>
          </>
        ) : (
          <p>Type both monthly averages as plain numbers (for example 9.05) to recalculate.</p>
        )}
      </div>
    </div>
  );
}


/** Newest month first, each row with its month-over-month change and source link. */
function coffeeHistoryTable(): PageTable {
  const months = [...data.months].reverse();
  const byMonth = new Map(data.months.map((m) => [m.month, m]));
  return {
    caption: "Coffee, Arabica — monthly averages, newest month first",
    columns: ["Month", "US$ per kg", "Change vs previous month", "Source"],
    rows: months.map((month) => {
      const value = month.values.coffee;
      const prev = byMonth.get(previousMonthCode(month.month));
      const prevValue = prev?.values.coffee;
      let change = "—";
      if (typeof value === "number" && typeof prevValue === "number" && prevValue !== 0) {
        const pct = ((value - prevValue) / prevValue) * 100;
        change = `${pct > 0 ? "up" : pct < 0 ? "down" : "unchanged"} ${fmt(Math.abs(pct), 1)}%`;
      }
      return {
        cells: [
          monthLabel(month.month),
          typeof value === "number" ? `$${fmt(value, 2)}` : "Not in this release",
          change,
          `[CMO monthly file](${data.source.fileUrl})`,
        ],
      };
    }),
  };
}

function previousMonthCode(code: string): string {
  const m = /^(\d{4})M(\d{2})$/.exec(code);
  if (!m) return code;
  const year = Number(m[1]);
  const month = Number(m[2]);
  return month === 1 ? `${year - 1}M12` : `${year}M${String(month - 1).padStart(2, "0")}`;
}

function CsvDownloadButton() {
  const [done, setDone] = useState(false);
  const csv = useMemo(() => {
    const byMonth = new Map(data.months.map((m) => [m.month, m]));
    const lines = ["month,usd_per_kg,change_vs_previous_month,unit,benchmark,source"];
    for (const month of data.months) {
      const value = month.values.coffee;
      const prev = byMonth.get(previousMonthCode(month.month))?.values.coffee;
      let change = "";
      if (typeof value === "number" && typeof prev === "number" && prev !== 0) {
        change = fmt(((value - prev) / prev) * 100, 1) + "%";
      }
      lines.push(
        [
          monthLabel(month.month),
          typeof value === "number" ? fmt(value, 2) : "",
          change,
          "US$ per kilogram",
          "Other Mild Arabicas, New York spot",
          data.source.fileUrl,
        ]
          .map((cell) => (cell.includes(",") ? `"${cell}"` : cell))
          .join(","),
      );
    }
    return lines.join("\n");
  }, []);

  function download() {
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "coffee-arabica-monthly-averages.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setDone(true);
  }

  return (
    <p>
      <button type="button" className="ss-primary" data-coffee-csv onClick={download}>
        Download CSV
      </button>{" "}
      {done && (
        <span role="status" aria-live="polite">
          Saved coffee-arabica-monthly-averages.csv
        </span>
      )}
    </p>
  );
}

/** Editable re-check of the two published November prices: difference, percent change and tonne value. */
function WorkedExample() {
  const [earlier, setEarlier] = useState("9.05");
  const [later, setLater] = useState("7.05");
  const e = Number(earlier);
  const l = Number(later);
  const ok =
    earlier.trim() !== "" &&
    later.trim() !== "" &&
    Number.isFinite(e) &&
    Number.isFinite(l) &&
    e !== 0;
  const signed = (value: number, digits = 2) => `${value > 0 ? "+" : value < 0 ? "-" : ""}${fmt(Math.abs(value), digits)}`;
  return (
    <div className="worked-example" data-coffee-example>
      <div className="we-inputs">
        <label className="field">
          <span className="field-label">November 2025 average (US$/kg)</span>
          <input type="number" step="0.01" inputMode="decimal" value={earlier} onChange={(ev) => setEarlier(ev.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">November 2026 average (US$/kg)</span>
          <input type="number" step="0.01" inputMode="decimal" value={later} onChange={(ev) => setLater(ev.target.value)} />
        </label>
      </div>
      <div role="status" aria-live="polite" className="we-result">
        {ok ? (
          <dl className="we-lines">
            <div><dt>Difference</dt><dd>{signed(l - e)} US$/kg</dd></div>
            <div><dt>Change</dt><dd>{signed(((l - e) / e) * 100)}%</dd></div>
            <div><dt>1 metric tonne at the later price</dt><dd>US${fmt(l * 1000, 2)}</dd></div>
          </dl>
        ) : (
          <p>Type both prices as plain numbers, e.g. 7.05 — the first must not be zero.</p>
        )}
      </div>
    </div>
  );
}

export default function CoffeePage(props: NativeRouteProps) {
  const { content } = props;
  const withTable: PageContent = {
    ...content,
    sections: content.sections.map((section) =>
      section.id === "monthly-history" ? { ...section, table: coffeeHistoryTable() } : section,
    ),
  };
  return (
    <ContentPage
      {...props}
      content={withTable}
      extra={<CsvDownloadButton />}
      extraBySection={{ "worked-example": <WorkedExample /> }}
    />
  );
}

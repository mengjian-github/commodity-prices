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

export default function CoffeePage(props: NativeRouteProps) {
  const { content } = props;
  const withTable: PageContent = {
    ...content,
    sections: content.sections.map((section) =>
      section.id === "monthly-history" ? { ...section, table: coffeeHistoryTable() } : section,
    ),
  };
  return <ContentPage {...props} content={withTable} extra={<CsvDownloadButton />} />;
}

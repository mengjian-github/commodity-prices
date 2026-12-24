"use client";

import { useMemo, useState } from "react";

import dataset from "../../lib/datasets/commodities.json";
import type { PageContent, PageTable } from "../../lib/content";
import { ContentPage } from "./ContentPage";
import type { NativeRouteProps } from "./registry";

type DatasetShape = {
  source: { name: string; fileUrl: string; release: string };
  commodities: { id: string; name: string; unit: string; benchmark: string }[];
  months: { month: string; values: Record<string, number | undefined> }[];
};

const data = dataset as unknown as DatasetShape;

const copper = data.commodities.find((c) => c.id === "copper");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function monthLabel(code: string): string {
  const m = /^(\d{4})M(\d{2})$/.exec(code);
  if (!m) return code;
  const idx = Number(m[2]) - 1;
  return `${MONTHS[idx] ?? code} ${m[1]}`;
}

function previousMonthCode(code: string): string {
  const m = /^(\d{4})M(\d{2})$/.exec(code);
  if (!m) return code;
  const year = Number(m[1]);
  const month = Number(m[2]);
  return month === 1 ? `${year - 1}M12` : `${year}M${String(month - 1).padStart(2, "0")}`;
}

function fmt(value: number, digits: number): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function changeText(month: { month: string; values: Record<string, number | undefined> }): string {
  const value = month.values.copper;
  const prev = data.months.find((m) => m.month === previousMonthCode(month.month))?.values.copper;
  if (typeof value !== "number" || typeof prev !== "number" || prev === 0) return "—";
  const pct = ((value - prev) / prev) * 100;
  return `${pct > 0 ? "up" : pct < 0 ? "down" : "unchanged"} ${fmt(Math.abs(pct), 1)}%`;
}

/** Newest month first, each row with its month-over-month change, per-kg figure and source link. */
function copperHistoryTable(): PageTable {
  const months = [...data.months].reverse();
  return {
    caption: "Copper — monthly averages, newest month first",
    columns: ["Month", "US$ per tonne", "US$ per kg", "Change vs previous month", "Source"],
    rows: months.map((month) => {
      const value = month.values.copper;
      return {
        cells: [
          monthLabel(month.month),
          typeof value === "number" ? `$${fmt(value, 2)}` : "Not in this release",
          typeof value === "number" ? `$${fmt(value / 1000, 4)}` : "—",
          changeText(month),
          `[CMO monthly file](${data.source.fileUrl})`,
        ],
      };
    }),
  };
}

/** The latest release's copper row: the answer block the page leads with. */
function latestTable(): PageTable {
  const latest = data.months[data.months.length - 1];
  const value = latest.values.copper;
  return {
    caption: `Copper monthly average, ${monthLabel(latest.month)} — release: ${data.source.release}`,
    columns: ["Month", "US$ per tonne", "US$ per kg", "Change vs previous month"],
    rows: [
      {
        cells: [
          monthLabel(latest.month),
          typeof value === "number" ? `$${fmt(value, 2)}` : "Not in this release",
          typeof value === "number" ? `$${fmt(value / 1000, 4)}` : "—",
          changeText(latest),
        ],
      },
    ],
  };
}

/** One worked example row beside the converter: the latest month, both units. */
function converterExampleTable(): PageTable {
  const latest = data.months[data.months.length - 1];
  const value = latest.values.copper;
  return {
    caption: `Worked example — ${monthLabel(latest.month)} monthly average`,
    columns: ["US$ per tonne", "US$ per kilogram"],
    rows: [
      {
        cells: [
          typeof value === "number" ? `$${fmt(value, 2)}` : "—",
          typeof value === "number" ? `$${fmt(value / 1000, 4)}` : "—",
        ],
      },
    ],
  };
}

function Converter() {
  const [tonnes, setTonnes] = useState("");
  const parsed = Number(tonnes.replace(/[^0-9.]/g, ""));
  const valid = tonnes.trim() !== "" && Number.isFinite(parsed) && parsed > 0;
  return (
    <div>
      <label className="field" htmlFor="copper-tonnes">
        <span className="field-label">A price in US$ per metric tonne</span>
        <input
          id="copper-tonnes"
          type="text"
          inputMode="decimal"
          placeholder="e.g. 13109.00"
          value={tonnes}
          onChange={(e) => setTonnes(e.target.value)}
        />
      </label>
      <p className="page-updated" role="status" aria-live="polite">
        {valid ? `= $${fmt(parsed / 1000, 4)} per kilogram` : "Enter a price in US$ per tonne to see it per kilogram."}
      </p>
    </div>
  );
}

function CsvDownloadButton() {
  const [done, setDone] = useState(false);
  const csv = useMemo(() => {
    const lines = ["month,usd_per_tonne,usd_per_kg,change_vs_previous_month,unit,benchmark,source"];
    for (const month of data.months) {
      const value = month.values.copper;
      const prev = data.months.find((m) => m.month === previousMonthCode(month.month))?.values.copper;
      let change = "";
      if (typeof value === "number" && typeof prev === "number" && prev !== 0) {
        change = fmt(((value - prev) / prev) * 100, 1) + "%";
      }
      lines.push(
        [
          monthLabel(month.month),
          typeof value === "number" ? fmt(value, 2) : "",
          typeof value === "number" ? fmt(value / 1000, 4) : "",
          change,
          "US$ per metric tonne",
          copper?.benchmark ?? "Standard grade, cathodes, LME spot",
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
    a.download = "copper-monthly-averages.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setDone(true);
  }

  return (
    <p>
      <button type="button" className="ss-primary" data-copper-csv onClick={download}>
        Download CSV
      </button>{" "}
      {done && (
        <span role="status" aria-live="polite">
          Saved copper-monthly-averages.csv
        </span>
      )}
    </p>
  );
}

export default function CopperPage(props: NativeRouteProps) {
  const { content } = props;
  const withTables: PageContent = {
    ...content,
    sections: content.sections.map((section) => {
      if (section.id === "latest") return { ...section, table: latestTable() };
      if (section.id === "history") return { ...section, table: copperHistoryTable() };
      if (section.id === "converter") return { ...section, table: converterExampleTable() };
      return section;
    }),
  };
  return (
    <ContentPage
      {...props}
      content={withTables}
      extraBySection={{
        converter: (
          <>
            <Converter />
            <CsvDownloadButton />
          </>
        ),
      }}
    />
  );
}

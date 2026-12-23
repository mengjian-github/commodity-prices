import type { NativeRouteProps } from "./registry";

import dataset from "../../lib/datasets/commodities.json";
import type { PageContent, PageTable } from "../../lib/content";
import { ContentPage } from "./ContentPage";

type DatasetShape = {
  source: { name: string; fileUrl: string; release: string };
  commodities: { id: string; name: string; unit: string; benchmark: string; perKg: boolean }[];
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

function perKg(unit: string, value: number): number | null {
  if (!Number.isFinite(value)) return null;
  if (/tonne/i.test(unit)) return value / 1000;
  if (/kilogram/i.test(unit)) return value;
  return null;
}

function fmt(value: number, digits: number): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function latestTable(): PageTable {
  const latest = data.months[data.months.length - 1];
  const label = monthLabel(latest.month);
  return {
    caption: `Monthly average prices, ${label} — release: ${data.source.release}`,
    columns: ["Commodity", "Unit", "Monthly average", "US$ per kg", "Benchmark", "Source"],
    rows: data.commodities.map((c) => {
      const value = latest.values[c.id];
      const kg = typeof value === "number" ? perKg(c.unit, value) : null;
      return {
        cells: [
          c.name,
          c.unit,
          typeof value === "number" ? `$${fmt(value, 2)}` : "Not in this release",
          kg === null ? "—" : `$${fmt(kg, 4)}`,
          c.benchmark,
          `[CMO monthly file](${data.source.fileUrl})`,
        ],
      };
    }),
  };
}

export default function PinkSheetGuidePage(props: NativeRouteProps) {
  const { content } = props;
  const withTable: PageContent = {
    ...content,
    sections: content.sections.map((section) =>
      section.id === "latest-pink-sheet-prices" ? { ...section, table: latestTable() } : section,
    ),
  };
  return <ContentPage {...props} content={withTable} />;
}

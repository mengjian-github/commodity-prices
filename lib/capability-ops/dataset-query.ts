import {
  paramList,
  paramNumber,
  type CapabilityResult,
  type CapabilityRunContext,
  type CapabilityValue,
} from "../capability-runtime";

// Searches, filters and ranks rows the page already publishes. The dataset is
// whatever the bound content section carries, so a code reference, a directory
// and a comparison table all use this one operation with different columns.
//
// No network call happens: the rows are already in the page.

function normalize(value: string): string {
  return value.toLowerCase().normalize("NFKD").replace(/\p{Diacritic}/gu, "");
}

export async function run(
  values: Record<string, CapabilityValue>,
  context: CapabilityRunContext,
): Promise<CapabilityResult> {
  const dataset = context.dataset;
  if (!dataset || !dataset.columns.length) {
    return {
      status: "empty",
      message: "No records are published for this view yet.",
    };
  }

  const searchColumns = paramList(context.params, "searchColumns").map(Number).filter((index) => Number.isFinite(index));
  const pageSize = paramNumber(context.params, "pageSize", 25);

  let query = "";
  let statusFilter = "";
  for (const [id, value] of Object.entries(values)) {
    if (typeof value !== "string" || !value.trim()) continue;
    if (/status|state|filter/i.test(id)) statusFilter = value.trim().toLowerCase();
    else if (!query) query = value.trim();
  }

  const needle = normalize(query);
  const matched = dataset.rows.filter((row) => {
    if (statusFilter && statusFilter !== "all" && (row.status ?? "").toLowerCase() !== statusFilter) return false;
    if (!needle) return true;
    const haystack = searchColumns.length
      ? searchColumns.map((index) => row.cells[index] ?? "").join(" ")
      : row.cells.join(" ");
    return normalize(haystack).includes(needle);
  });

  if (!matched.length) {
    return {
      status: "empty",
      message: query || statusFilter
        ? "No record matches that search."
        : "No records are published for this view yet.",
      detail: `${dataset.rows.length} record${dataset.rows.length === 1 ? "" : "s"} published${dataset.lastCheckedAt ? `, last checked ${dataset.lastCheckedAt}` : ""}.`,
    };
  }

  const counts = matched.reduce<Record<string, number>>((totals, row) => {
    const key = row.status ?? "unspecified";
    totals[key] = (totals[key] ?? 0) + 1;
    return totals;
  }, {});

  return {
    status: "success",
    table: {
      columns: dataset.columns,
      rows: matched.slice(0, pageSize),
      lastCheckedAt: dataset.lastCheckedAt,
      total: matched.length,
    },
    diagnostics: [
      { label: "Matches", value: `${matched.length} of ${dataset.rows.length}` },
      ...Object.entries(counts).map(([key, count]) => ({ label: key, value: String(count) })),
      ...(dataset.lastCheckedAt ? [{ label: "Last checked", value: dataset.lastCheckedAt }] : []),
    ],
  };
}

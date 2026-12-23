"use client";

import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { Cards } from "../Layout";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";
import dataset from "../../lib/datasets/commodities.json";

// The coffee preset landing: the same monthly dashboard the home reaches
// after manual selection, opened on the coffee series, with per-kg
// conversion, percent change and the CSV download in one place.

type Dataset = {
  collection: string;
  observedAt: string;
  source: { name: string; fileUrl: string };
  commodities: { id: string; name: string; unit: string }[];
  months: { month: string; values: Record<string, number> }[];
};

const data = dataset as unknown as Dataset;
const SERIES_ID = "coffee";

function monthLabel(raw: string): string {
  const [year, m] = raw.split("M");
  const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const idx = Number(m) - 1;
  return `${names[idx] ?? m} ${year}`;
}

function perKg(unit: string, value: number): number | null {
  if (unit === "US$ per kilogram" || unit === "US$/kg") return value;
  if (unit.includes("tonne")) return value / 1000;
  return null;
}

function pctChange(prev: number | null, now: number): number | null {
  if (prev === null || !isFinite(prev) || prev === 0) return null;
  return ((now - prev) / prev) * 100;
}

function fmt(value: number, digits = 2): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function fmtPct(value: number | null): string {
  if (value === null) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${fmt(value, 1)}%`;
}

type Row = {
  month: string;
  price: number | null;
  perKgValue: number | null;
  change: number | null;
  gap: boolean;
};

export default function CoffeePricePage({ content, config }: NativeRouteProps) {
  const s = uiStringsFor((config.language as "en") ?? "en");
  const commodity = data.commodities.find((c) => c.id === SERIES_ID) ?? data.commodities[0];
  const newestMonth = data.months[data.months.length - 1]?.month ?? "";

  const rows: Row[] = (() => {
    if (!commodity) return [];
    let prev: number | null = null;
    return data.months.map((m) => {
      const value = m.values[commodity.id];
      const row: Row = {
        month: m.month,
        price: typeof value === "number" ? value : null,
        perKgValue: typeof value === "number" ? perKg(commodity.unit, value) : null,
        change: typeof value === "number" ? pctChange(prev, value) : null,
        gap: typeof value !== "number",
      };
      if (typeof value === "number") prev = value;
      return row;
    });
  })();

  function downloadCsv() {
    if (!commodity) return;
    const headers = [s["tool.col.month"], s["tool.col.price"], s["tool.col.perkg"], s["tool.col.change"], s["tool.col.source"]];
    const lines = [headers.join(",")];
    for (const r of rows) {
      const cells = [
        r.month,
        r.price === null ? "" : fmt(r.price, 2),
        r.perKgValue === null ? "" : fmt(r.perKgValue, 4),
        fmtPct(r.change),
        r.price === null ? "" : data.source.fileUrl,
      ];
      lines.push(cells.map((c) => (c.includes(",") ? `"${c}"` : c)).join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${s["tool.csv.filename"]}-${commodity.id}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <SiteHeader config={config} />
      <main id="main" className="page">
        <div className="container">
          <section className="tool-hero" id="tool">
            <h1>{content.h1}</h1>
            <p className="page-lede">{content.heroText}</p>

            <div
              className="tool-panel"
              data-capability="history-table"
              data-operation="dataset-query"
              data-state={rows.length > 0 ? "success" : "empty"}
            >
              <h2 className="tool-output-heading">{s["tool.output.heading"]}</h2>
              <div data-tool-output aria-live="polite">
                {commodity && (
                  <div className="tool-meta-row">
                    <p className="tool-meta">
                      {commodity.name} · {commodity.unit} ·{" "}
                      <time dateTime={data.observedAt.slice(0, 10)}>
                        {s["tool.lastChecked"]} {data.observedAt.slice(0, 10)}
                      </time>
                    </p>
                    <button
                      type="button"
                      className="ss-secondary"
                      onClick={downloadCsv}
                      aria-label={s["tool.download.aria"]}
                      data-shipsite-export="csv"
                    >
                      {s["tool.download"]}
                    </button>
                  </div>
                )}

                <div className="ss-scroll">
                  <table className="price-table">
                    <thead>
                      <tr>
                        <th scope="col">{s["tool.col.month"]}</th>
                        <th scope="col">{s["tool.col.price"]}</th>
                        <th scope="col">{s["tool.col.perkg"]}</th>
                        <th scope="col">{s["tool.col.change"]}</th>
                        <th scope="col">{s["tool.col.source"]}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...rows].reverse().map((r) => (
                        <tr key={r.month} data-gap={r.gap ? "lag" : undefined}>
                          <td>{monthLabel(r.month)}</td>
                          {r.gap ? (
                            <td colSpan={3} className="gap-cell">
                              {s["tool.gap.lag"]} — {s["tool.gap.reason"]} {monthLabel(newestMonth)}
                            </td>
                          ) : (
                            <>
                              <td className="num">
                                {fmt(r.price as number, 2)} <span className="unit">{commodity.unit}</span>
                              </td>
                              <td className="num">{r.perKgValue === null ? "—" : `$${fmt(r.perKgValue as number, 4)}`}</td>
                              <td
                                className="num"
                                data-dir={r.change !== null && r.change > 0 ? "up" : r.change !== null && r.change < 0 ? "down" : undefined}
                              >
                                {fmtPct(r.change)}
                              </td>
                            </>
                          )}
                          <td>
                            {r.price === null ? (
                              "—"
                            ) : (
                              <a href={data.source.fileUrl} rel="noopener nofollow" target="_blank">
                                {s["tool.source"]}
                              </a>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="tool-note">{s["tool.scrollHint"]}</p>
              </div>
            </div>
          </section>

          {content.sections.map((section) => (
            <section key={section.id} id={section.id} className="page-section">
              <h2>{section.title}</h2>
              <p>{renderCopy(section.body)}</p>
              {section.items && (
                <ul className="points">
                  {section.items.map((item) => (
                    <li key={item.title}>
                      <strong>{item.title}</strong> — {renderCopy(item.body)}
                    </li>
                  ))}
                </ul>
              )}
              {section.table && (
                <div className="ss-scroll">
                  <table className="plain-table">
                    {section.table.caption && <caption>{section.table.caption}</caption>}
                    <thead>
                      <tr>
                        {section.table.columns.map((c) => (
                          <th scope="col" key={c}>
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {section.table.rows.map((row, i) => (
                        <tr key={i}>
                          {row.cells.map((cell, j) => (
                            <td key={j}>{cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ))}

          {content.faq && content.faq.length > 0 && (
            <section id="faq" className="page-section">
              <h2>FAQ</h2>
              <dl className="faq">
                {content.faq.map((item) => (
                  <div key={item.question} className="faq-item">
                    <dt>{item.question}</dt>
                    <dd>{renderCopy(item.answer)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          {content.closing && (
            <section id="closing" className="page-section closing-section">
              <h2>{content.closing.heading}</h2>
              <p>{renderCopy(content.closing.note)}</p>
              <a className="ss-btn ss-primary" href={content.closing.action.href}>
                {content.closing.action.label}
              </a>
            </section>
          )}

          <section id="related" className="page-section related-pages">
            <h2>Elsewhere on this site</h2>
            <Cards>
              <a className="ss-card" href="#tool">
                <strong>Back to the coffee dashboard</strong>
                <span>The monthly table, per-kilogram conversion and CSV export on this page.</span>
              </a>
              <a className="ss-card" href="/">
                <strong>All commodity prices</strong>
                <span>Copper, aluminum, wheat and the other monthly series in one dashboard.</span>
              </a>
              <a className="ss-card" href="/updates/">
                <strong>Dataset updates</strong>
                <span>Which release each figure came from, and when the data lag closes.</span>
              </a>
              <a className="ss-card" href="/pricing/">
                <strong>Pricing</strong>
                <span>The free plan this page runs on, and what a paid plan would add.</span>
              </a>
            </Cards>
          </section>
        </div>
      </main>
      <SiteFooter config={config} />
    </>
  );
}

function renderCopy(value: string) {
  const text = String(value ?? "");
  const chunks = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g);
  return chunks.map((chunk, index) => {
    const bold = /^\*\*([^*]+)\*\*$/.exec(chunk);
    if (bold) return <strong key={index}>{bold[1]}</strong>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(chunk);
    if (!link) return chunk;
    const label = link[1];
    const href = link[2];
    if (href.startsWith("https://")) {
      return (
        <a key={index} href={href} data-prose-link="" rel="nofollow noopener" target="_blank">
          {label}
        </a>
      );
    }
    return (
      <a key={index} href={href} data-prose-link="">
        {label}
      </a>
    );
  });
}

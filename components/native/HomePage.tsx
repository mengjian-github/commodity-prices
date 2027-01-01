"use client";

import { useMemo, useState } from "react";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";
import type { PageSection } from "../../lib/content";
import dataset from "../../lib/datasets/commodities.json";

type Dataset = {
  collection: string;
  observedAt: string;
  source: { name: string; fileUrl: string };
  commodities: { id: string; name: string; unit: string }[];
  months: { month: string; values: Record<string, number> }[];
};

const data = dataset as unknown as Dataset;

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

function WorkedExample({ ex }: { ex: NonNullable<PageSection["workedExample"]> }) {
  const [latestText, setLatestText] = useState<string>(String(ex.latest));
  const [priorText, setPriorText] = useState<string>(String(ex.prior));
  const latest = Number(latestText.replace(/,/g, ""));
  const prior = Number(priorText.replace(/,/g, ""));
  const valid = Number.isFinite(latest) && Number.isFinite(prior) && prior !== 0;
  const change = valid ? ((latest - prior) / prior) * 100 : null;
  const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return (
    <div className="worked-example">
      <div className="worked-fields">
        <label className="field">
          <span className="field-label">{ex.latestLabel}</span>
          <input
            type="number"
            inputMode="decimal"
            value={latestText}
            onChange={(e) => setLatestText(e.target.value)}
            aria-label={ex.latestLabel}
          />
        </label>
        <label className="field">
          <span className="field-label">{ex.priorLabel}</span>
          <input
            type="number"
            inputMode="decimal"
            value={priorText}
            onChange={(e) => setPriorText(e.target.value)}
            aria-label={ex.priorLabel}
          />
        </label>
      </div>
      <p className="worked-sum" aria-live="polite">
        {valid ? (
          <>
            (({fmt(latest)} − {fmt(prior)}) ÷ {fmt(prior)}) × 100 ={" "}
            <strong>
              {change !== null && change >= 0 ? "+" : ""}
              {change !== null ? fmt(Math.round(change * 10) / 10) : ""}%
            </strong>
          </>
        ) : (
          <>Enter two numbers with a non-zero earlier month to see the change.</>
        )}
      </p>
    </div>
  );
}

export default function HomePage({ content, config }: NativeRouteProps) {
  const s = uiStringsFor((config.language as "en") ?? "en");
  const [commodityId, setCommodityId] = useState<string>(data.commodities[0]?.id ?? "copper");
  const [range, setRange] = useState<"12" | "24" | "all">("12");
  const commodity = data.commodities.find((c) => c.id === commodityId) ?? data.commodities[0];
  const newestMonth = data.months[data.months.length - 1]?.month ?? "";

  const rows: Row[] = useMemo(() => {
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
  }, [commodity]);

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
      <a className="ss-skip-link" href="#main">Skip to main content</a>
      <SiteHeader config={config} />
      <main id="main" tabIndex={-1} className="page">
        <div className="container">
          <section className="tool-hero" id="tool">
            <h1>{content.h1}</h1>

            <div
              className="tool-panel"
              data-capability="history-table"
              data-operation="dataset-query"
              data-state={rows.length > 0 ? "success" : "empty"}
            >
              <div className="tool-controls">
                <label className="field">
                  <span className="field-label">{s["tool.commodity.label"]}</span>
                  <select
                    data-tool-input="commodity"
                    aria-label={s["tool.commodity.label"]}
                    value={commodityId}
                    onChange={(e) => setCommodityId(e.target.value)}
                  >
                    {data.commodities.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <span className="field-hint">{s["tool.commodity.hint"]}</span>
                </label>
                <details className="tool-more">
                  <summary>{s["tool.more"]}</summary>
                  <label className="field">
                    <span className="field-label">{s["tool.range.label"]}</span>
                    <select
                      data-tool-input="range"
                      aria-label={s["tool.range.label"]}
                      value={range}
                      onChange={(e) => setRange(e.target.value as "12" | "24" | "all")}
                    >
                      <option value="12">{s["tool.range.12"]}</option>
                      <option value="24">{s["tool.range.24"]}</option>
                      <option value="all">{s["tool.range.all"]}</option>
                    </select>
                    <span className="field-hint">{s["tool.scrollHint"]}</span>
                  </label>
                </details>
              </div>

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
                  <button type="button" className="ss-secondary" onClick={downloadCsv} aria-label={s["tool.download.aria"]} data-shipsite-export="csv">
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
                    {(range === "all" ? [...rows].reverse() : [...rows.slice(-Number(range))].reverse()).map((r) => (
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
                            <td className="num" data-dir={r.change !== null && r.change > 0 ? "up" : r.change !== null && r.change < 0 ? "down" : undefined}>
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

          <p className="page-lede">{renderCopy(content.heroText)}</p>

          {content.sections.map((section) => {
            const split = section.id === "worked-example" || section.id === "source-check";
            const itemsTable = section.items && (
              <table className="points-table">
                <tbody>
                  {section.items.map((item) => (
                    <tr key={item.title}>
                      <th scope="row">{item.title}</th>
                      <td>{renderCopy(item.body)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            );
            const main = (
              <>
                {section.body.split(/\r?\n\r?\n/).map((para, i) => (
                  <SectionBlock key={i} text={para} title={section.title} />
                ))}
                {section.stepGroups?.map((group) => (
                  <div key={group.heading} className="step-group">
                    <h3>{group.heading}</h3>
                    <ol className="steps" role="list">
                      {group.steps.map((step) => (
                        <li key={step.title}>
                          <strong className="step-title">{step.title}</strong>
                          <span className="step-body">{renderCopy(step.body)}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </>
            );
            return (
              <section key={section.id} id={section.id} className="page-section">
                <h2>{section.title}</h2>
                {split ? (
                  <>
                    <div className="section-split">
                      <div className="section-main">{main}</div>
                      <aside className="section-aside">
                        {section.workedExample && <WorkedExample ex={section.workedExample} />}
                        {section.id === "source-check" && itemsTable}
                      </aside>
                    </div>
                    {section.id === "worked-example" && itemsTable}
                  </>
                ) : (
                  <>
                    {main}
                    {section.items && itemsTable}
                  </>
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
              {section.steps && (
                <ol className="steps" role="list">
                  {section.steps.map((step) => (
                    <li key={step.title}>
                      <strong className="step-title">{step.title}</strong>
                      <span className="step-body">{renderCopy(step.body)}</span>
                    </li>
                  ))}
                </ol>
              )}
              </section>
            );
          })}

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
        </div>
      </main>
      <SiteFooter config={config} />
    </>
  );
}


function SectionBlock({ text, title }: { text: string; title: string }) {
  const lines = text.trim().split(/\r?\n/);
  const plain = <p>{renderCopy(text)}</p>;
  if (lines.length < 3 || !lines.every((line) => /^\s*\|.*\|\s*$/.test(line)) || text.includes("\\|")) return plain;
  const [columns, rule, ...dataRows] = lines.map((line) =>
    line.trim().slice(1, -1).split("|").map((cell) => cell.trim()),
  );
  if (
    columns.length < 2 || columns.some((cell) => !cell) ||
    rule.length !== columns.length || !rule.every((cell) => /^:?-{3,}:?$/.test(cell)) ||
    dataRows.some((row) => row.length !== columns.length)
  ) return plain;

  return (
    <div className="ss-scroll series-scroll" role="region" aria-label={title} tabIndex={0}>
      <table className="ss-table" aria-label={title}>
        <thead>
          <tr>{columns.map((label, i) => <th scope="col" key={i}>{renderCopy(label)}</th>)}</tr>
        </thead>
        <tbody>
          {dataRows.map(([series, ...values], i) => (
            <tr key={i}>
              <th scope="row">{renderCopy(series)}</th>
              {values.map((value, j) => <td key={j} data-label={columns[j + 1]}><span>{renderCopy(value)}</span></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
      return <a key={index} href={href} data-prose-link="" rel="nofollow noopener" target="_blank">{label}</a>;
    }
    return <a key={index} href={href} data-prose-link="">{label}</a>;
  });
}

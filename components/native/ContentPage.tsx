"use client";

import { useMemo, useState } from "react";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";
import type { FormEvent, ReactNode } from "react";
import { siteConfig as config } from "@/lib/site-config";

// The shared inner-page composition: one column of approved copy, each section
// rendered in content order, with the contact form the only page adds controls of
// its own. Each route's page file passes its content and config straight through.

export function ContactForm({ language }: { language?: string }) {
  const s = uiStringsFor((language as "en") ?? "en");
  const [status, setStatus] = useState<string>("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const email = String(fd.get("email") ?? "").trim();
    const message = String(fd.get("message") ?? "").trim();
    if (!message) return setStatus(s["contact.status.empty"]);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setStatus(s["contact.status.invalid"]);
    setBusy(true);
    setStatus(s["contact.sending"]);
    try {
      const res = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, message, path: "/contact/" }),
      });
      setStatus(res.ok ? s["contact.status.stored"] : s["contact.status.failed"]);
      if (res.ok) form.reset();
    } catch {
      setStatus(s["contact.status.failed"]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="contact-form" data-shipsite-contact onSubmit={submit}>
      <label className="field">
        <span className="field-label">{s["contact.name"]}</span>
        <input type="text" name="name" autoComplete="name" />
      </label>
      <label className="field">
        <span className="field-label">{s["contact.email"]}</span>
        <input type="email" name="email" required autoComplete="email" />
      </label>
      <label className="field">
        <span className="field-label">{s["contact.message"]}</span>
        <textarea name="message" rows={6} required />
      </label>
      <button type="submit" className="ss-primary" disabled={busy} aria-busy={busy}>
        {busy ? s["contact.sending"] : s["contact.submit"]}
      </button>
      <p data-shipsite-status role="status" aria-live="polite">
        {status}
      </p>
    </form>
  );
}

export function ContentPage({
  content,
  showForm,
  extra,
  extraBySection,
  heroExtra,
}: NativeRouteProps & { showForm?: boolean; extra?: ReactNode; extraBySection?: Record<string, ReactNode>; heroExtra?: ReactNode }) {
  return (
    <>
      <a className="ss-skip-link" href="#main">Skip to main content</a>
      <SiteHeader config={config} />
      <main id="main" tabIndex={-1} className="page">
        <div className="container narrow">
          <section className="page-hero">
            <h1>{content.h1}</h1>
            <p className="tool-lede">{renderCopy(content.heroText)}</p>
            {heroExtra}
          </section>
          {content.show_last_updated && content.lastUpdated && (
            <p className="page-updated">
              <time dateTime={content.lastUpdated}>
                Last updated {new Date(content.lastUpdated + "T00:00:00Z").toLocaleDateString("en-US", {
                  year: "numeric", month: "long", day: "numeric", timeZone: "UTC",
                })}
              </time>
            </p>
          )}
          {content.sections.map((section) => (
            <section key={section.id} id={section.id} className="page-section">
              <h2>{section.title}</h2>
              {section.body.split("\n\n").map((paragraph, i) => (
                <p key={i}>{renderInline(paragraph)}</p>
              ))}
              {section.items && section.items.length > 0 && (
                <table className="points-table">
                  <tbody>
                    {section.items.map((item) => (
                      <tr key={item.title}>
                        <th scope="row">{item.title}</th>
                        <td>{renderInline(item.body)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
                            <td key={j}>{renderInline(cell)}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {extraBySection?.[section.id] ?? (extra && section.table ? extra : null)}
            </section>
          ))}
          {showForm ? <ContactForm language={config.language} /> : null}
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
        </div>
      </main>
      <SiteFooter config={config} />
    </>
  );
}

export default ContentPage;

/** Body copy carries occasional markdown links; render them as anchors. */
function renderInline(body: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*\n]+)\*|\[([^\]]+)\]\(([^)]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(body)) !== null) {
    if (m.index > last) parts.push(body.slice(last, m.index));
    if (m[1] !== undefined) parts.push(<strong key={`b${i++}`}>{renderInline(m[1])}</strong>);
    else if (m[2] !== undefined) parts.push(<em key={`i${i++}`}>{renderInline(m[2])}</em>);
    else parts.push(<a key={`a${i++}`} href={m[4]}>{m[3]}</a>);
    last = m.index + m[0].length;
  }
  if (last < body.length) parts.push(body.slice(last));
  return parts;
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

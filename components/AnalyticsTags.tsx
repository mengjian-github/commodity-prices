"use client";

// Renders nothing. On the production build only it appends the owner's
// analytics tags, read from lib/site-config.json's analyticsTags key, to
// document.head. Every URL this file names is one of the vendors' script
// addresses; nothing else appears here.
//
// The vendors' bootstrap (dataLayer / gtag / clarity queues) is ordinary
// JavaScript in this effect, never script text: an inline <script> would
// need a hash per build to pass the enforced script-src. Each tag is
// appended once per load and skipped if the page already carries it (a
// duplicate GTM container counts every hit twice).
//
// Every vendor block is wrapped in its own try/catch: a failure in one
// third-party tag must never surface as an uncaught exception (e.g. the
// cross-origin "Script error" / undefined .apply noise seen in session
// replay) nor block the other vendors.

import { useEffect } from "react";
import siteConfig from "@/lib/site-config.json";

type AnalyticsTags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

function appendScript(src: string, configure?: (el: HTMLScriptElement) => void): void {
  try {
    if (document.querySelector(`script[src="${src}"]`)) return;
    const el = document.createElement("script");
    el.src = src;
    el.async = true;
    configure?.(el);
    document.head.appendChild(el);
  } catch {
    // A script that cannot be appended is skipped, never thrown.
  }
}

export function AnalyticsTags() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    if ((window as unknown as { __analyticsTagsLoaded?: boolean }).__analyticsTagsLoaded) return;
    const tags = (siteConfig as { analyticsTags?: AnalyticsTags }).analyticsTags;
    if (!tags) return;
    (window as unknown as { __analyticsTagsLoaded?: boolean }).__analyticsTagsLoaded = true;

    // Google Tag Manager first: its dataLayer queue must exist before GA4
    // pushes its config into the same queue.
    if (tags.gtm) {
      try {
        window.dataLayer = window.dataLayer || [];
        window.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
        appendScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`);
      } catch {
        // GTM failing never blocks the other tags.
      }
    }

    if (tags.ga4) {
      try {
        window.dataLayer = window.dataLayer || [];
        window.gtag = function () {
          const queue = window.dataLayer;
          // Guard the queue and its push; fall back to a plain array if
          // another script replaced or broke it.
          if (queue && typeof queue.push === "function") {
            queue.push(arguments);
          } else {
            const fallback: unknown[] = [];
            fallback.push(arguments);
            window.dataLayer = fallback;
          }
        };
        window.gtag("js", new Date());
        window.gtag("config", tags.ga4);
        appendScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`);
      } catch {
        // GA4 failing never blocks the other tags.
      }
    }

    if (tags.clarity) {
      try {
        // Official Clarity queue shape: push the arguments object, not a
        // rest-parameter array, so clarity.js replays the queue correctly
        // and no malformed entry triggers an undefined .apply error.
        if (typeof window.clarity !== "function") {
          window.clarity = function () {
            (window.clarity!.q = window.clarity!.q || []).push(arguments);
          };
        }
        // No clarity("init", ...) call: clarity.js (0.8.82-beta) has no
        // "init" method in its api map — replaying a queued "init" throws
        // "Cannot read properties of undefined (reading 'apply')" inside
        // the cross-origin script ("Script error." on every load). The
        // /tag/<project> script reads the project id from its own URL and
        // starts itself; only "event"/"set" calls belong in the queue.
        appendScript(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`);
      } catch {
        // Clarity failing never blocks the other tags.
      }
    }

    if (tags.cloudflare) {
      try {
        appendScript("https://static.cloudflareinsights.com/beacon.min.js", (el) => {
          el.setAttribute("data-cf-beacon", JSON.stringify({ token: tags.cloudflare }));
        });
      } catch {
        // Cloudflare Insights failing never blocks the other tags.
      }
    }

    if (tags.plausible?.src) {
      try {
        try {
          if (new URL(tags.plausible.src).protocol !== "https:") return;
        } catch {
          return;
        }
        appendScript(tags.plausible.src, (el) => {
          if (tags.plausible?.domain) el.setAttribute("data-domain", tags.plausible.domain);
        });
      } catch {
        // Plausible failing never blocks anything else.
      }
    }
  }, []);

  return null;
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
  }
}

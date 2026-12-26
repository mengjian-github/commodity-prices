"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Brand, Footer, Header } from "@/components/Layout";
import { AccountArea } from "@/components/AccountArea";
import type { SiteConfig } from "@/lib/site-config";

type FooterGroup = { title?: string; links: { label: string; href: string }[] };

/**
 * The site's own chrome. The header takes the approved config straight from the
 * page (config: SiteConfig), marks the current path with aria-current from
 * usePathname, and paints config.brandLogo as its mark. This site launches
 * free first, so it renders no account control at all.
 */
export function SiteHeader({ config, currentPath }: { config: SiteConfig; currentPath?: string }) {
  const pathname = usePathname();
  const here = (currentPath ?? pathname ?? "/").replace(/\/$/, "") || "/";
  // config.nav is typed in lib/site-config.ts as { label: string; href: string }[]
  const nav = config.nav ?? [];
  const links: ReactNode = nav.map((item) => {
    const href = (item.href ?? "/").replace(/\/$/, "") || "/";
    return (
      <a key={item.href} href={item.href} aria-current={here === href ? "page" : undefined}>
        {item.label}
      </a>
    );
  });
  return (
    <Header
      brand={
        <Brand
          name={config.brandName}
          logo={
            config.brandLogo ? (
              <img className="brand-logo" src={config.brandLogo} alt="" width={28} height={28} />
            ) : undefined
          }
        />
      }
      links={links}
      actions={<AccountArea />}
    />
  );
}

export function SiteFooter({ config }: { config: SiteConfig }) {
  const groups = (config.footerGroups ?? []) as FooterGroup[];
  return (
    <Footer smallprint={config.footerNote || `© ${new Date().getFullYear()} ${config.brandName}`}>
      {groups.map((group) => (
        <nav
          key={group.title ?? group.links[0]?.href ?? "links"}
          className="ss-footer-group"
          aria-label={group.title}
        >
          {group.title ? <h2 className="ss-footer-heading">{group.title}</h2> : null}
          <ul className="ss-footer-links">
            {group.links.map((item) => (
              <li key={item.href}>
                <a href={item.href}>{item.label}</a>
              </li>
            ))}
          </ul>
        </nav>
      ))}
    </Footer>
  );
}

import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import { ContactPage } from "./InnerPages";
import { CookiesPage } from "./InnerPages";
import { PricingWithPlans } from "./InnerPages";
import { PrivacyPage } from "./InnerPages";
import { RefundPage } from "./InnerPages";
import { TermsPage } from "./InnerPages";
import { UpdatesPage } from "./InnerPages";
import AluminumPage from "./AluminumPage";
import CoffeePage from "./CoffeePage";
import CopperPage from "./CopperPage";
import PinkSheetGuidePage from "./PinkSheetGuidePage";
import WheatPage from "./WheatPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/contact/": ContactPage,
  "/cookies/": CookiesPage,
  "/pricing/": PricingWithPlans,
  "/privacy/": PrivacyPage,
  "/refund/": RefundPage,
  "/terms/": TermsPage,
  "/updates/": UpdatesPage,
  "/world-bank-pink-sheet-commodity-prices/": PinkSheetGuidePage,
  "/commodities/aluminum/": AluminumPage,
  "/commodities/coffee/": CoffeePage,
  "/commodities/copper/": CopperPage,
  "/commodities/wheat/": WheatPage,
};


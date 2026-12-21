"use client";

import type { NativeRouteProps } from "./registry";
import ContentPage from "./ContentPage";

import updatesContent from "@/content/updates.json";
import contactContent from "@/content/contact.json";
import pricingContent from "@/content/pricing.json";
import privacyContent from "@/content/privacy.json";
import termsContent from "@/content/terms.json";
import cookiesContent from "@/content/cookies.json";
import refundContent from "@/content/refund.json";

function page(content: NativeRouteProps["content"], showForm = false) {
  return function InnerPage(props: NativeRouteProps) {
    return <ContentPage {...props} content={content} showForm={showForm} />;
  };
}

export const UpdatesPage = page(updatesContent as unknown as NativeRouteProps["content"]);
export const ContactPage = page(contactContent as unknown as NativeRouteProps["content"], true);
export const PricingPage = page(pricingContent as unknown as NativeRouteProps["content"]);
export const PrivacyPage = page(privacyContent as unknown as NativeRouteProps["content"]);
export const TermsPage = page(termsContent as unknown as NativeRouteProps["content"]);
export const CookiesPage = page(cookiesContent as unknown as NativeRouteProps["content"]);
export const RefundPage = page(refundContent as unknown as NativeRouteProps["content"]);

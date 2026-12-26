"use client";

import type { NativeRouteProps } from "./registry";
import ContentPage from "./ContentPage";
import { Plans, PlanCard } from "@/components/Layout";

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

/** The pricing page renders like every inner page, but its plans section gains the site's real plan cards with each tier's checkout link. */
export function PricingWithPlans(props: NativeRouteProps) {
  return (
    <ContentPage {...props} content={pricingContent as unknown as NativeRouteProps["content"]} extraBySection={{ plans: (
      <Plans periods={{ month: "Monthly", year: "Yearly" }} defaultPeriod="month">
        <PlanCard
          name="Free"
          price="$0"
          period="forever"
          features={[
            "Full monthly historical dashboard",
            "Benchmark definitions and charts",
            "USD per tonne to kilogram converter",
            "Single-commodity CSV export",
            "No account, no payment details",
          ]}
          action={<a href="/#dashboard">Use it free</a>}
        />
        <PlanCard
          name="Pro"
          price="$5"
          period="per month"
          terms="Cancel anytime. Renews monthly until you cancel."
          featured
          billing="month"
          features={[
            "Everything in Free",
            "Batch export of up to 4 commodities",
            "25 saved views",
            "Update email series of up to 10 messages",
            "Support replies within 2 days",
          ]}
          action={<a href="/api/pay/checkout?plan=pro" data-shipsite-checkout data-product="pro">Get Pro — $5/month</a>}
        />
        <PlanCard
          name="Pro yearly"
          price="$50"
          period="per year"
          terms="$4.17/month equivalent — save about 17% against paying monthly."
          billing="year"
          features={[
            "Everything in Free",
            "Batch export of up to 4 commodities",
            "25 saved views",
            "Update email series of up to 10 messages",
            "Support replies within 2 days",
          ]}
          action={<a href="/api/pay/checkout?plan=pro-annual" data-shipsite-checkout data-product="pro-annual">Get Pro — $50/year</a>}
        />
      </Plans>
    ) }} />
  );
}
export const PrivacyPage = page(privacyContent as unknown as NativeRouteProps["content"]);
export const TermsPage = page(termsContent as unknown as NativeRouteProps["content"]);
export const CookiesPage = page(cookiesContent as unknown as NativeRouteProps["content"]);
export const RefundPage = page(refundContent as unknown as NativeRouteProps["content"]);

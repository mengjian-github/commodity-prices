"use client";

import { useEffect, useState } from "react";
import type { NativeRouteProps } from "./registry";
import ContentPage from "./ContentPage";
import { Plans, PlanCard } from "@/components/Layout";
import { useAccount } from "@/components/AccountArea";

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
function PortalNotice() {
  const [message, setMessage] = useState("");
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("portal") === "sign-in-first") {
      setMessage("To manage or cancel your plan, sign in first — the account menu at the top right then carries a Manage plan item that opens the billing portal.");
    } else if (params.get("portal") === "unavailable") {
      setMessage("The billing portal is not available right now. Please try again later or write to us through the contact page.");
    } else if (params.get("checkout") === "success") {
      setMessage("Thank you — your payment went through. Pro is now active on your account, and you can manage or cancel it any time from the account menu at the top right.");
    } else if (params.get("checkout") === "cancelled") {
      setMessage("Checkout was cancelled — you were not charged. The Free plan stays available, and you can start Pro whenever you like.");
    }
  }, []);
  if (!message) return null;
  return <p style={{ marginTop: "var(--space-4, 16px)", maxWidth: "80ch" }}>{message}</p>;
}

export function PricingWithPlans(props: NativeRouteProps) {
  return (
    <ContentPage {...props} content={pricingContent as unknown as NativeRouteProps["content"]} heroExtra={(
      <div>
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
            "Everything in Pro monthly",
            "Same features and limits, billed once a year",
          ]}
          action={<a href="/api/pay/checkout?plan=pro-annual" data-shipsite-checkout data-product="pro-annual">Get Pro — $50/year</a>}
        />
      </Plans>
      <RestorePurchase />
      <PortalNotice />
      <p style={{ marginTop: "var(--space-4, 16px)", maxWidth: "80ch" }}>
        Already Pro?{" "}
        <a href="/api/pay/portal" data-shipsite-billing-portal>Manage or cancel your plan</a>{" "}
        — it opens Stripe's billing portal, where the subscription can be cancelled at any time.
      </p>
      </div>
    )} />
  );
}

/** Bought without an account (guest checkout)? Restoring is signing back in: the Worker matches the
 *  purchase's buyer email to the verified Google sign-in email server-side, never from a return URL. */
function RestorePurchase() {
  const account = useAccount();
  if (account.status === "signed-in") {
    const bought = account.plan !== "free";
    return (
      <p style={{ marginTop: "var(--space-4, 16px)", maxWidth: "80ch" }}>
        {bought
          ? <>Bought on another device? You are signed in, and this account's Pro plan is active here too.</>
          : <>Signed in, but no purchase is on this email yet. If you paid with another Google account, sign out and sign back in with that one.</>}
      </p>
    );
  }
  return (
    <p style={{ marginTop: "var(--space-4, 16px)", maxWidth: "80ch" }}>
      Bought Pro before?{" "}
      <a href={`/api/auth/google/start?returnTo=${encodeURIComponent("/pricing/")}`} data-shipsite-restore-purchase>Restore your purchase</a>{" "}
      — sign in with the Google account you paid with, and the purchase is matched to your sign-in email on the server.
    </p>
  );
}
export const PrivacyPage = page(privacyContent as unknown as NativeRouteProps["content"]);
export const TermsPage = page(termsContent as unknown as NativeRouteProps["content"]);
export const CookiesPage = page(cookiesContent as unknown as NativeRouteProps["content"]);
export const RefundPage = page(refundContent as unknown as NativeRouteProps["content"]);

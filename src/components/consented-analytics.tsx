"use client";

import Script from "next/script";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import PlerdyScript from "@/components/plerdy-script";
import { useCookieCategory } from "@/lib/use-cookie-consent";

const GA_MEASUREMENT_ID = "G-H24ZSXX8TG";

/**
 * Renders every measurement tool — Vercel Web Analytics + Speed Insights,
 * Ahrefs Web Analytics, Google Analytics (gtag.js) and Plerdy — only when the
 * visitor has allowed the "analytics" cookie category. Reacts live to consent
 * changes via the shared cookie-consent event, so enabling analytics takes
 * effect without a full page reload. Ahrefs is cookieless, but we still gate it
 * here to honour the consent UI's "analytics stays off unless you allow it"
 * promise and keep all measurement tools in one place. Google Analytics and
 * Plerdy set cookies and track behaviour, so gating them is mandatory, not just
 * tidy — and the Cookie Policy names all five tools.
 *
 * The third-party tags load with `lazyOnload`, once the page has loaded and the
 * browser is idle: gtag.js alone is ~170KB and none of them is needed to show
 * or use the page.
 *
 * Revoking consent stops these from mounting again, but tags that inject their
 * own <script> imperatively (Plerdy) or install globals (gtag) keep running
 * until the next page load — unmounting a next/script cannot unload code the
 * browser already executed. The legally load-bearing half is that nothing here
 * runs before consent.
 */
export default function ConsentedAnalytics() {
  // Read in the browser (pages are shared between visitors); nothing mounts
  // before hydration, which is also when it mounted before.
  const allowed = useCookieCategory("analytics");

  if (!allowed) {
    return null;
  }

  return (
    <>
      <SpeedInsights />
      <Analytics />
      <Script
        src="https://analytics.ahrefs.com/analytics.js"
        data-key="SPXNhltKaN3KRW+jCF6zmw"
        strategy="lazyOnload"
      />
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`}
        strategy="lazyOnload"
      />
      <Script id="google-analytics" strategy="lazyOnload">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', '${GA_MEASUREMENT_ID}');
        `}
      </Script>
      <PlerdyScript />
    </>
  );
}

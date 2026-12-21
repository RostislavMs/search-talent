import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import AppShell from "@/components/app-shell";
import ConsentedAnalytics from "@/components/consented-analytics";
import HydrationCleanupScript from "@/components/hydration-cleanup-script";
import ThemeScript from "@/components/theme-script";
import { isLocale, locales } from "@/lib/i18n/config";
import { getMetadataBase } from "@/lib/seo";
import { themeChromeColors } from "@/lib/theme-client";
import "../globals.css";

/**
 * The root layout. It sits under [locale] so <html lang> comes straight from
 * the URL, and it reads no cookies or headers: a page that reads none either
 * can then be cached and served the same to every guest and crawler. Theme,
 * cookie consent and the signed-in viewer are settled in the browser —
 * ThemeScript paints the theme before first paint, the header loads the viewer.
 */
export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export const viewport: Viewport = {
  // The light toolbar colour; ThemeScript and `applyThemeToDocument` switch it
  // to the dark one for readers on the dark theme.
  themeColor: themeChromeColors.light,
  // Android otherwise lays the keyboard over the page without resizing it,
  // so the 100dvh messages layout keeps its height and the composer ends up
  // behind the keyboard.
  interactiveWidget: "resizes-content",
};

export const metadata: Metadata = {
  metadataBase: getMetadataBase(),
  title: {
    default: "SearchTalent — Specialist Profiles & Creative Portfolios",
    template: "%s | SearchTalent",
  },
  description:
    "Community platform where developers, designers, and IT specialists publish portfolios, projects, and articles. Discover talent and showcase your work.",
  // No `keywords`: Google has ignored the meta keywords tag since 2009, and a
  // single site-wide list shipped on every page said nothing about any of them.
  icons: {
    icon: [{ url: "/favicon.webp", type: "image/webp" }],
    shortcut: "/favicon.webp",
  },
};

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;

  if (!isLocale(locale)) {
    notFound();
  }

  return (
    <html lang={locale} data-theme="light" suppressHydrationWarning>
      <head>
        <ThemeScript />
        <HydrationCleanupScript />
        <meta
          name="google-site-verification"
          content="-W2K0yXTapxiAm15YJGOXbyi0Wm0CQP1ktEJjDFXYaY"
        />
      </head>
      {/* `svh`, not `vh`: on a phone 100vh is the height with the browser bar
          collapsed, so a full-height page came out one toolbar taller than the
          screen — the messages view scrolled as a whole. */}
      <body className="min-h-svh" suppressHydrationWarning>
        {/* The animated web background lives only on the sign-in screens and
            the 404 and error pages — see components/interactive-background. */}
        <div className="relative flex min-h-svh flex-col">
          <AppShell locale={locale}>{children}</AppShell>
        </div>
        {/* Plerdy renders inside ConsentedAnalytics, behind the same
            analytics-consent gate as the other measurement tools. */}
        <ConsentedAnalytics />
      </body>
    </html>
  );
}

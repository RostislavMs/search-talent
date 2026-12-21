import type { Metadata } from "next";
import { cookies } from "next/headers";
import AppShell from "@/components/app-shell";
import InteractiveBackground from "@/components/interactive-background";
import NotFoundState from "@/components/not-found-state";
import ThemeScript from "@/components/theme-script";
import { defaultLocale, isLocale, localeCookieName } from "@/lib/i18n/config";
import { getMetadataBase } from "@/lib/seo";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: getMetadataBase(),
  title: "404 | SearchTalent",
  robots: { index: false },
};

/**
 * The 404 for a URL outside every route. The root layout lives under [locale]
 * (so <html lang> comes from the URL), which leaves no layout to wrap an
 * unmatched path in; this page brings its own document. Rare enough to read
 * the locale cookie.
 */
export default async function GlobalNotFound() {
  const cookieLocale = (await cookies()).get(localeCookieName)?.value;
  const locale =
    cookieLocale && isLocale(cookieLocale) ? cookieLocale : defaultLocale;

  return (
    <html lang={locale} data-theme="light" suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body className="min-h-svh" suppressHydrationWarning>
        <div className="relative flex min-h-svh flex-col">
          <AppShell locale={locale}>
            <InteractiveBackground />
            <NotFoundState locale={locale} />
          </AppShell>
        </div>
      </body>
    </html>
  );
}

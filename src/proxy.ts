import { NextResponse, type NextRequest } from "next/server";
import {
  createLocalePath,
  detectPreferredLocale,
  getLocaleFromPathname,
  isLocale,
  localeCookieName,
} from "@/lib/i18n/config";
import { applySecurityHeaders } from "@/lib/security/headers";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const [, maybeLocale] = pathname.split("/");

  if (pathname.startsWith("/api") || pathname === "/project-media") {
    return applySecurityHeaders(await updateSession(request));
  }

  if (!isLocale(maybeLocale || "")) {
    const cookieLocale = request.cookies.get(localeCookieName)?.value || null;
    const preferredLocale =
      cookieLocale && isLocale(cookieLocale)
        ? cookieLocale
        : detectPreferredLocale(request.headers.get("accept-language"));
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = createLocalePath(
      getLocaleFromPathname(`/${preferredLocale}`),
      pathname,
    );

    // This redirect is content-negotiated: its target depends on the
    // `Accept-Language` header and the `locale` cookie. Next.js otherwise labels
    // middleware redirects `Cache-Control: public`, which lets a shared cache
    // (CDN/proxy/browser) store one locale's redirect for `/` and replay it for
    // every visitor — the "everyone lands on /uk" bug. Keep it out of shared
    // caches and declare what it varies on.
    const redirect = NextResponse.redirect(redirectUrl);
    redirect.headers.set("Cache-Control", "private, no-store");
    redirect.headers.set("Vary", "Accept-Language, Cookie");

    return applySecurityHeaders(redirect);
  }

  // No locale cookie here: a page response that sets a cookie is never stored
  // by the CDN, so every cached page would be rendered again. The language
  // switcher remembers the reader's choice instead.
  const response = await updateSession(request);

  return applySecurityHeaders(response);
}

// The middleware only matters for pages and the API: locale, session, headers.
// Generated images, feeds, text files and other assets need none of it, and
// every request it skips is CPU the deployment does not bill.
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|\\.well-known/|favicon.ico|robots.txt|llms.txt|sitemap.xml|sitemap.xsl|sitemap/|.*/opengraph-image|.*/twitter-image|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|bmp|txt|xml|woff2?|webmanifest|map|mp4|webm|pdf)$).*)",
  ],
};

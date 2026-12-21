import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { buildLoginHref, sanitizeNextPath } from "@/lib/auth/redirect";
import { createLocalePath, isLocale, type Locale } from "@/lib/i18n/config";

const privateSections = new Set(["my-space", "analytics", "onboarding"]);

/**
 * Whether the request carries a Supabase session cookie: `sb-<ref>-auth-token`,
 * split into `.0`, `.1` chunks when large, plus the PKCE `-code-verifier` an
 * OAuth sign-in leaves behind.
 */
export function hasAuthCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some(({ name }) => name.startsWith("sb-") && name.includes("-auth-token"));
}

function readSection(request: NextRequest) {
  const [, maybeLocale, section] = request.nextUrl.pathname.split("/");
  const locale = isLocale(maybeLocale || "") ? (maybeLocale as Locale) : null;
  return { locale, section };
}

/** Signed-in-only pages send a guest to the login, then back to the page. */
function redirectGuestFromPrivatePage(request: NextRequest): NextResponse | null {
  const { locale, section } = readSection(request);
  if (!locale || !section || !privateSections.has(section)) return null;

  const url = new URL(
    buildLoginHref(locale, `${request.nextUrl.pathname}${request.nextUrl.search}`),
    request.url,
  );
  return NextResponse.redirect(url);
}

export async function updateSession(request: NextRequest) {
  // Forward the URL locale to the render as a request header so the root layout
  // (which sits above the [locale] segment and can't read the route param) can
  // set <html lang> from the actual path, not just the cookie. Without this a
  // cookieless request — every crawler's first hit — mislabels /en/ as lang="uk".
  const [, pathLocale] = request.nextUrl.pathname.split("/");
  const requestHeaders = new Headers(request.headers);
  if (isLocale(pathLocale || "")) {
    requestHeaders.set("x-locale", pathLocale as Locale);
  }

  let response = NextResponse.next({
    request: { headers: requestHeaders },
  });

  // A request without a Supabase auth cookie has no session to read or refresh
  // — every guest and every crawler. Building the client for it was the bulk of
  // the middleware's CPU, so it only gets the one rule that applies to it:
  // signed-in-only pages send it to the login.
  if (!hasAuthCookie(request)) {
    return redirectGuestFromPrivatePage(request) ?? response;
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );

          response = NextResponse.next({ request: { headers: requestHeaders } });

          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const {
    data: { session },
  } = await supabase.auth.getSession();

  const user = session?.user;
  const { locale, section } = readSection(request);

  if (!user) {
    const redirect = redirectGuestFromPrivatePage(request);
    if (redirect) return redirect;
  }

  // Already authenticated — keep users out of the login/signup pages, sending
  // them where the link meant to take them. (reset-password is intentionally
  // excluded: someone signed in may still follow a reset link from the email.)
  if (user && locale && (section === "login" || section === "signup")) {
    const next = sanitizeNextPath(request.nextUrl.searchParams.get("next"), locale);
    const url = new URL(next ?? createLocalePath(locale, "/my-space"), request.url);
    return NextResponse.redirect(url);
  }

  return response;
}

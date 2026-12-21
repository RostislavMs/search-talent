import { localeCookieName, type Locale } from "@/lib/i18n/config";

/**
 * Remembers the reader's language for the bare "/" redirect. Written by the
 * language switcher in the browser: setting it from the middleware put a
 * Set-Cookie on every page, and the CDN does not store such responses.
 */
export function rememberLocaleChoice(locale: Locale) {
  if (typeof document === "undefined") return;
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${localeCookieName}=${locale}; path=/; max-age=31536000; samesite=lax${secure}`;
}

"use client";

import { useSyncExternalStore } from "react";
import {
  allowsCookieCategory,
  cookieConsentUpdatedEvent,
  getCookieConsentFromDocument,
  type CookieConsent,
} from "@/lib/cookie-consent";

type Category = Parameters<typeof allowsCookieCategory>[1];

function subscribe(callback: () => void) {
  window.addEventListener(cookieConsentUpdatedEvent, callback);
  return () => window.removeEventListener(cookieConsentUpdatedEvent, callback);
}

/**
 * The visitor's answer to the cookie banner, read in the browser: pages are
 * cached and shared between visitors, so the server cannot know it.
 * `undefined` until the page has hydrated, `null` when the visitor has not
 * answered yet.
 */
export function useCookieConsent(): CookieConsent | null | undefined {
  // The cookie string itself is the snapshot: stable while unchanged, so React
  // does not re-render in a loop, and parsed only when it changes below.
  const raw = useSyncExternalStore(
    subscribe,
    () => document.cookie,
    () => undefined,
  );
  return raw === undefined ? undefined : getCookieConsentFromDocument();
}

/**
 * Whether one consent category is allowed; `undefined` until hydrated, so an
 * effect can wait instead of acting on a guess.
 */
export function useCookieCategory(category: Category): boolean | undefined {
  return useSyncExternalStore(
    subscribe,
    () => allowsCookieCategory(getCookieConsentFromDocument(), category),
    () => undefined,
  );
}

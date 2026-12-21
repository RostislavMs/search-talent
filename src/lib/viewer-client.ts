"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { AppViewer } from "@/lib/app-viewer";
import { viewerCacheKey } from "@/lib/viewer-cache-key";

/**
 * Who is signed in, loaded in the browser. Pages are cached and served the
 * same to every guest, so the header learns about the viewer here instead of
 * from the server render.
 *
 * - `unknown`: before hydration (the server render and the first client paint).
 * - `guest`: no Supabase session cookie, settled at once without a request.
 * - `loading`: a session cookie is there, /api/viewer is on its way.
 * - `signed-in` / `guest` after the answer (an expired session is a guest).
 */
export type ViewerState =
  | { status: "unknown"; viewer: null }
  | { status: "guest"; viewer: null }
  | { status: "loading"; viewer: null }
  | { status: "signed-in"; viewer: NonNullable<AppViewer> };

const unknownState: ViewerState = { status: "unknown", viewer: null };
const guestState: ViewerState = { status: "guest", viewer: null };
const loadingState: ViewerState = { status: "loading", viewer: null };

/** Refetch on navigation at most this often, so a profile edit shows up soon. */
const refreshAfterMs = 60_000;

let state: ViewerState = unknownState;
let fetchedAt = 0;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function setState(next: ViewerState) {
  state = next;
  remember(next);
  listeners.forEach((listener) => listener());
}

/**
 * The last signed-in viewer, kept in this browser so the next page shows the
 * header at once (refreshed in the background), and the header's shape for
 * ThemeScript's placeholders before first paint. Cleared for a guest, so a
 * sign-out leaves nothing behind.
 */
function remember(next: ViewerState) {
  try {
    const root = document.documentElement;
    if (next.status === "signed-in") {
      window.localStorage.setItem(viewerCacheKey, JSON.stringify(next.viewer));
      root.dataset.viewer = next.viewer.messages.show ? "3" : "2";
    } else if (next.status === "guest") {
      window.localStorage.removeItem(viewerCacheKey);
      delete root.dataset.viewer;
    }
  } catch {
    // Storage blocked: the header just waits for /api/viewer.
  }
}

function readCachedViewer(): NonNullable<AppViewer> | null {
  try {
    const raw = window.localStorage.getItem(viewerCacheKey);
    const parsed = raw ? (JSON.parse(raw) as AppViewer) : null;
    return parsed && typeof parsed === "object" && parsed.messages ? parsed : null;
  } catch {
    return null;
  }
}

/** Same rule as the middleware: `sb-<ref>-auth-token`, chunked or not. */
export function hasSessionCookie(cookie: string): boolean {
  return cookie
    .split(";")
    .some((part) => {
      const name = part.trim().split("=")[0] ?? "";
      return name.startsWith("sb-") && name.includes("-auth-token");
    });
}

async function load() {
  try {
    const response = await fetch("/api/viewer", {
      cache: "no-store",
      credentials: "same-origin",
    });
    const data = response.ok
      ? ((await response.json()) as { viewer: AppViewer })
      : { viewer: null };
    fetchedAt = Date.now();
    setState(data.viewer ? { status: "signed-in", viewer: data.viewer } : guestState);
  } catch {
    // Offline or a server error: keep what was shown; a guest stays a guest.
    if (state.status === "loading") setState(guestState);
  }
}

/**
 * Settles the state from the cookie and, when signed in, (re)loads the viewer.
 * `force` skips the throttle — after an edit that changes the header.
 */
export function refreshViewer(force = false): Promise<void> {
  if (typeof document === "undefined") return Promise.resolve();

  if (!hasSessionCookie(document.cookie)) {
    if (state.status !== "guest") setState(guestState);
    return Promise.resolve();
  }

  if (inFlight) return inFlight;
  if (!force && state.status === "signed-in" && Date.now() - fetchedAt < refreshAfterMs) {
    return Promise.resolve();
  }

  if (state.status !== "signed-in") setState(loadingState);
  inFlight = load().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (state.status === "unknown") {
    // Signed in before on this browser: show that at once, then check.
    const cached = hasSessionCookie(document.cookie) ? readCachedViewer() : null;
    if (cached) {
      state = { status: "signed-in", viewer: cached };
      void refreshViewer(true);
    } else {
      void refreshViewer();
    }
  }
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The viewer for client components. Pass the current pathname to recheck on
 * navigation (throttled), so signing in elsewhere or editing the profile is
 * picked up without a full reload.
 */
export function useViewer(pathname?: string): ViewerState {
  const current = useSyncExternalStore(
    subscribe,
    () => state,
    () => unknownState,
  );

  useEffect(() => {
    if (pathname !== undefined) void refreshViewer();
  }, [pathname]);

  return current;
}

/** Test hook: back to the pre-hydration state. */
export function resetViewerStoreForTests() {
  state = unknownState;
  fetchedAt = 0;
  inFlight = null;
  listeners.clear();
}

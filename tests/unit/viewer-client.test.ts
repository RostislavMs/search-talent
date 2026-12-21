// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hasSessionCookie,
  refreshViewer,
  resetViewerStoreForTests,
} from "@/lib/viewer-client";
import { viewerCacheKey } from "@/lib/viewer-cache-key";

function clearCookies() {
  for (const part of document.cookie.split(";")) {
    const name = part.trim().split("=")[0];
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

describe("viewer-client", () => {
  beforeEach(() => {
    resetViewerStoreForTests();
    clearCookies();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("spots the Supabase session cookie, chunked or not", () => {
    expect(hasSessionCookie("")).toBe(false);
    expect(hasSessionCookie("locale=uk; theme=dark")).toBe(false);
    expect(hasSessionCookie("locale=uk; sb-abc-auth-token=x")).toBe(true);
    expect(hasSessionCookie("sb-abc-auth-token.1=x")).toBe(true);
  });

  it("settles a guest without asking the server", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await refreshViewer();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads the viewer once when the session cookie is there", async () => {
    document.cookie = "sb-abc-auth-token=x; path=/";
    const viewer = {
      displayName: "Ann",
      email: null,
      username: "ann",
      avatarUrl: null,
      isAdmin: false,
      hasCompanies: false,
      hasApplications: false,
      messages: { show: false, unread: 0 },
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ viewer }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await refreshViewer();
    // Throttled: a second check right away does not ask again.
    await refreshViewer();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/viewer",
      expect.objectContaining({ cache: "no-store" }),
    );

    // Forced (after an edit), it does.
    await refreshViewer(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("remembers the header shape for the next page and forgets it for a guest", async () => {
    document.cookie = "sb-abc-auth-token=x; path=/";
    const viewer = {
      displayName: "Ann",
      email: null,
      username: "ann",
      avatarUrl: null,
      isAdmin: false,
      hasCompanies: false,
      hasApplications: false,
      messages: { show: true, unread: 2 },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ viewer }) }),
    );

    await refreshViewer();
    expect(document.documentElement.dataset.viewer).toBe("3");
    expect(JSON.parse(window.localStorage.getItem(viewerCacheKey) ?? "null")).toEqual(viewer);

    // Signed out: the session cookie is gone.
    clearCookies();
    await refreshViewer(true);
    expect(document.documentElement.dataset.viewer).toBeUndefined();
    expect(window.localStorage.getItem(viewerCacheKey)).toBeNull();
  });
});

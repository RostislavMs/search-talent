import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const createServerClient = vi.fn();
vi.mock("@supabase/ssr", () => ({
  createServerClient: (...args: unknown[]) => createServerClient(...args),
}));

import { hasAuthCookie, updateSession } from "@/lib/supabase/middleware";

function request(path: string, cookie?: string) {
  return new NextRequest(`https://searchtalent.dev${path}`, {
    headers: cookie ? { cookie } : {},
  });
}

describe("updateSession for guests", () => {
  beforeEach(() => {
    createServerClient.mockReset();
    createServerClient.mockReturnValue({
      auth: { getSession: async () => ({ data: { session: null } }) },
    });
  });

  it("spots the Supabase auth cookie, chunked or not", () => {
    expect(hasAuthCookie(request("/uk"))).toBe(false);
    expect(hasAuthCookie(request("/uk", "locale=uk; theme=dark"))).toBe(false);
    expect(hasAuthCookie(request("/uk", "sb-abc-auth-token=x"))).toBe(true);
    expect(hasAuthCookie(request("/uk", "sb-abc-auth-token.0=x"))).toBe(true);
    expect(hasAuthCookie(request("/uk", "sb-abc-auth-token-code-verifier=x"))).toBe(true);
  });

  it("serves a guest page without building a Supabase client", async () => {
    const response = await updateSession(request("/uk/projects", "locale=uk"));

    expect(createServerClient).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("still sends a guest from a signed-in-only page to the login", async () => {
    const response = await updateSession(request("/uk/my-space?tab=projects"));

    expect(createServerClient).not.toHaveBeenCalled();
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/uk/login");
    expect(location.searchParams.get("next")).toBe("/uk/my-space?tab=projects");
  });

  it("reads the session when the auth cookie is there", async () => {
    const response = await updateSession(request("/uk/my-space", "sb-abc-auth-token=x"));

    expect(createServerClient).toHaveBeenCalledTimes(1);
    // An expired or invalid cookie is still a guest: off to the login.
    expect(response.status).toBe(307);
  });
});

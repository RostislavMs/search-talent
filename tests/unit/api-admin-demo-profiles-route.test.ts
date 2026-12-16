import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/moderation-server", () => ({ getCurrentViewerRole: vi.fn() }));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));
vi.mock("@/lib/db/leaderboards", () => ({ LEADERBOARDS_CACHE_TAG: "leaderboards" }));
vi.mock("@/lib/db/section-visibility", () => ({
  SECTION_VISIBILITY_CACHE_TAG: "section-visibility",
}));

import { POST } from "@/app/api/admin/demo-profiles/route";
import { getCurrentViewerRole } from "@/lib/moderation-server";
import { revalidateTag } from "next/cache";

type Rpc = ReturnType<typeof vi.fn>;

function viewer({ user = true, isAdmin = true, rpc }: { user?: boolean; isAdmin?: boolean; rpc?: Rpc }) {
  const supabase = { rpc: rpc ?? vi.fn(async () => ({ data: 5, error: null })) };
  vi.mocked(getCurrentViewerRole).mockResolvedValue({
    supabase,
    user: user ? { id: "admin" } : null,
    isAdmin,
  } as unknown as Awaited<ReturnType<typeof getCurrentViewerRole>>);
  return supabase;
}

function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/admin/demo-profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/admin/demo-profiles", () => {
  it("turns away guests and non-admins before touching the database", async () => {
    const guest = viewer({ user: false });
    expect((await post({ hidden: true })).status).toBe(401);
    expect(guest.rpc).not.toHaveBeenCalled();

    const member = viewer({ isAdmin: false });
    expect((await post({ hidden: true })).status).toBe(403);
    expect(member.rpc).not.toHaveBeenCalled();
  });

  it("needs a yes/no answer", async () => {
    const admin = viewer({});
    expect((await post({ hidden: "yes" })).status).toBe(400);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("hands the switch to the database and drops the cached lists", async () => {
    const admin = viewer({});
    const response = await post({ hidden: true });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, changed: 5 });
    expect(admin.rpc).toHaveBeenCalledWith("set_demo_profiles_hidden", { p_hidden: true });
    expect(vi.mocked(revalidateTag).mock.calls.map(([tag]) => tag)).toEqual(
      expect.arrayContaining(["leaderboards", "discovery", "related", "section-visibility"]),
    );
  });

  it("reports a database refusal and keeps the caches", async () => {
    viewer({
      rpc: vi.fn(async () => ({ data: null, error: { message: "Only admins can hide or show demo profiles" } })),
    });
    const response = await post({ hidden: false });

    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/Only admins/);
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});

import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { LEADERBOARDS_CACHE_TAG } from "@/lib/db/leaderboards";
import { SECTION_VISIBILITY_CACHE_TAG } from "@/lib/db/section-visibility";
import { getCurrentViewerRole } from "@/lib/moderation-server";
import { parseJsonRequest } from "@/lib/validation/request";

const demoVisibilitySchema = z.object({ hidden: z.boolean() });

/**
 * Hides or shows every demo profile, with its projects, in one go. The rule
 * lives in set_demo_profiles_hidden(); this route only checks the caller and
 * drops the cached lists that still hold the old set of profiles.
 */
export async function POST(request: Request) {
  const context = await getCurrentViewerRole();

  if (!context.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!context.isAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = await parseJsonRequest(request, demoVisibilitySchema);

  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { data, error } = await context.supabase.rpc("set_demo_profiles_hidden", {
    p_hidden: parsed.data.hidden,
  });

  if (error) {
    return NextResponse.json(
      { error: error.message || "Could not change demo profiles" },
      { status: 400 },
    );
  }

  // Home (recent work, hero), catalogs, similar specialists and the menu
  // counts are cached; the next visit should already see the new set.
  for (const tag of [
    LEADERBOARDS_CACHE_TAG,
    SECTION_VISIBILITY_CACHE_TAG,
    "discovery",
    "related",
    "directories",
  ]) {
    revalidateTag(tag, { expire: 0 });
  }

  return NextResponse.json({ success: true, changed: Number(data ?? 0) });
}

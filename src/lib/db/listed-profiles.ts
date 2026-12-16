import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isProfileListed } from "@/lib/constants/visibility";

const PAGE_SIZE = 1000;

/**
 * Users whose profile clears the listing bar (LISTED_PROFILE_MIN_PROJECTS
 * public, published projects). Lists of people — the catalog, facet pages,
 * "similar specialists" — show only these; every profile page stays open by
 * its link.
 *
 * Returns null when the read fails, which callers treat as "don't filter":
 * a hiccup here should never empty the catalog.
 */
export async function loadListedUserIds(
  supabase: SupabaseClient,
): Promise<Set<string> | null> {
  const counts = new Map<string, number>();

  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("projects")
      .select("owner_id")
      .eq("status", "published")
      .eq("moderation_status", "approved")
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) {
      console.error("[listed-profiles] project owners failed:", error.message);
      return null;
    }

    for (const row of (data ?? []) as { owner_id: string | null }[]) {
      if (row.owner_id) {
        counts.set(row.owner_id, (counts.get(row.owner_id) ?? 0) + 1);
      }
    }

    if (!data || data.length < PAGE_SIZE) {
      break;
    }
  }

  const listed = new Set<string>();
  for (const [userId, count] of counts) {
    if (isProfileListed(count)) {
      listed.add(userId);
    }
  }
  return listed;
}

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Demo profiles (profiles.is_demo) are sample portfolios run by the platform,
 * not real people. They are labelled on the page, cannot be contacted, and
 * stay out of rankings, rank badges, the home hero example, the sitemap and
 * search engines.
 *
 * Every read goes through here and fails open to "not demo", so a page never
 * breaks if the column is missing (e.g. code deployed before the migration).
 */
export async function loadDemoUserIds(
  supabase: SupabaseClient,
): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("profiles")
    .select("user_id")
    .eq("is_demo", true);

  if (error) {
    console.error("[demo-profiles] demo list failed:", error.message);
    return new Set();
  }

  return new Set(
    ((data ?? []) as { user_id: string | null }[])
      .map((row) => row.user_id)
      .filter((id): id is string => Boolean(id)),
  );
}

export async function isDemoUser(
  supabase: SupabaseClient,
  userId: string | null | undefined,
): Promise<boolean> {
  if (!userId) {
    return false;
  }

  const { data, error } = await supabase
    .from("profiles")
    .select("is_demo")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    console.error("[demo-profiles] demo check failed:", error.message);
    return false;
  }

  return Boolean((data as { is_demo?: boolean } | null)?.is_demo);
}

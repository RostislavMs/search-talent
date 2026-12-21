import { hasVacancyApplications } from "@/lib/db/applications";
import { hasCompanyMembership } from "@/lib/db/companies";
import { getMessagingSummary } from "@/lib/db/messages";
import { summaryBadgeCount } from "@/lib/messages";
import { getActivePopup, type ActivePopup } from "@/lib/db/popups";
import { ensureProfileForUser } from "@/lib/db/profile";
import { getSectionVisibility } from "@/lib/db/section-visibility";
import type { SectionVisibility } from "@/lib/section-visibility";
import type { Locale } from "@/lib/i18n/config";
import { getDictionary, type Dictionary } from "@/lib/i18n/dictionaries";
import type { createClient } from "@/lib/supabase/server";
import type { AppViewer } from "@/lib/app-viewer";

export type { AppViewer } from "@/lib/app-viewer";


/**
 * Only lets through avatar hosts that next.config.ts allows for the image
 * optimizer — an unlisted host would throw at render time. Shared with the
 * feedback page, which shows the same viewer identity strip.
 */
export function normalizeViewerAvatarUrl(value: string | null | undefined) {
  if (!value) {
    return null;
  }

  try {
    const url = new URL(value);
    const allowedHosts = new Set([
      "lh3.googleusercontent.com",
      "avatars.githubusercontent.com",
    ]);
    const supabaseHost = process.env.NEXT_PUBLIC_SUPABASE_URL
      ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname
      : null;

    if (supabaseHost) {
      allowedHosts.add(supabaseHost);
    }

    // Uploaded avatars live on Cloudflare R2 (see lib/storage/r2). The public
    // host comes from R2_PUBLIC_BASE_URL — without it here, freshly uploaded
    // avatars are silently rejected and the header falls back to the initial.
    const r2Host = process.env.R2_PUBLIC_BASE_URL
      ? new URL(process.env.R2_PUBLIC_BASE_URL).hostname
      : null;

    if (r2Host) {
      allowedHosts.add(r2Host);
    }

    return allowedHosts.has(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * What every page's shell needs and every visitor shares: the dictionary, the
 * active popup and which sections are on. Nothing here reads cookies, so the
 * pages around it can be cached; the viewer is loaded by the header from
 * /api/viewer (see lib/viewer-client).
 */
export async function getAppShellData(locale: Locale): Promise<{
  dictionary: Dictionary;
  activePopup: ActivePopup | null;
  sections: SectionVisibility;
}> {
  const [activePopup, sections] = await Promise.all([
    getActivePopup(locale),
    getSectionVisibility(),
  ]);

  return { dictionary: getDictionary(locale), activePopup, sections };
}

type ServerSupabase = Awaited<ReturnType<typeof createClient>>;

/** The signed-in person for the header, or null for a guest. */
export async function loadViewer(supabase: ServerSupabase): Promise<AppViewer> {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return null;
  }

  const [profile, { data: adminRecord }, hasCompanies, hasApplications, messaging] = await Promise.all([
    ensureProfileForUser(supabase, user),
    supabase
      .from("platform_admins")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle(),
    // False on any error, including before the companies migration runs.
    hasCompanyMembership(supabase, user.id),
    // False on any error, including before the applications migration runs.
    hasVacancyApplications(supabase, user.id),
    // Empty on any error, including before the messages migration runs.
    getMessagingSummary(supabase),
    // Product metrics: last activity, for retention. The database only writes
    // when the stored value is over an hour old, and a failure (e.g. before the
    // migration) must not cost the page anything, so the result is ignored.
    supabase.rpc("touch_user_activity").then(
      () => null,
      () => null,
    ),
  ]);

  return {
    displayName: profile?.name || null,
    email: user.email || null,
    username: profile?.username || null,
    avatarUrl: normalizeViewerAvatarUrl(profile?.avatar_url),
    isAdmin: Boolean(adminRecord),
    hasCompanies,
    hasApplications,
    messages: {
      show: messaging.hasConversations || hasCompanies,
      unread: summaryBadgeCount(messaging),
    },
  };
}

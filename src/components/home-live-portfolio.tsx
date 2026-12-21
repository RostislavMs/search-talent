import type { ReactNode } from "react";
import PublicProfileShowcase from "@/components/public-profile-showcase";
import LocalizedLink from "@/components/ui/localized-link";
import ScaledPreview from "@/components/ui/scaled-preview";
import { getGuestProfilePageData } from "@/lib/db/public";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { toProfileVisitorView } from "@/lib/profile-visitor-view";
import { getSiteUrl } from "@/lib/seo";
import { hostFromUrl } from "@/lib/view-tracking";

const LABEL = "text-xs font-semibold uppercase tracking-eyebrow text-white/55";

/**
 * The home hero's example: the real profile page, drawn live from its data
 * and the author's own styling, scaled into a browser window. It is the page
 * as a visitor sees it (never the owner's edit view), with nothing inside it
 * focusable or clickable: the whole window is one link to the profile.
 *
 * `fallback` is shown when the page cannot be loaded.
 */
export default async function HomeLivePortfolio({
  username,
  locale,
  dictionary,
  fallback,
}: {
  username: string;
  locale: string;
  dictionary: Dictionary;
  fallback: ReactNode;
}) {
  // Read as a guest: the home page is cached and the same for every visitor.
  const data = await getGuestProfilePageData(username, locale).catch(() => null);

  if (!data) {
    return fallback;
  }

  const copy = dictionary.home.example;
  const view = data.isOwner ? toProfileVisitorView(data) : data;
  const displayName = view.profile.name || username;
  const host = hostFromUrl(getSiteUrl()) ?? "searchtalent.dev";

  return (
    <div>
      <p className={LABEL}>{copy.label}</p>

      <div className="group relative mt-3 overflow-hidden rounded-2xl border border-white/15 shadow-[0_24px_60px_rgba(2,6,23,0.45)] transition hover:-translate-y-0.5 hover:border-white/35">
        {/* Browser chrome: the address is the link the author shares. */}
        <div className="flex items-center gap-3 border-b border-white/10 bg-black/55 px-3 py-2">
          <span className="flex shrink-0 gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-white/25" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/25" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/25" />
          </span>
          <span className="min-w-0 flex-1 truncate rounded-full bg-white/10 px-3 py-1 text-center text-[11px] text-white/75">
            {host}/u/{username}
          </span>
        </div>

        <ScaledPreview className="h-[17rem] bg-[color:var(--background)] text-left sm:h-[19rem]">
          <div inert aria-hidden="true">
            <PublicProfileShowcase
              locale={locale}
              dictionary={dictionary}
              data={view}
              embedded
            />
          </div>
        </ScaledPreview>

        <LocalizedLink
          href={`/u/${username}`}
          className="absolute inset-0 z-10 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        >
          <span className="sr-only">
            {copy.cta}: {displayName}
          </span>
        </LocalizedLink>
      </div>
    </div>
  );
}

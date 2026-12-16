import type { Dictionary } from "@/lib/i18n/dictionaries";
import LocalizedLink from "@/components/ui/localized-link";
import OptimizedImage from "@/components/ui/optimized-image";
import { formatOpenToList } from "@/lib/open-to";
import { formatScore } from "@/lib/plural";

type CreatorCardData = {
  username: string | null;
  name?: string | null;
  headline?: string | null;
  avatar_url?: string | null;
  score?: number | null;
  categoryName?: string | null;
  countryName?: string | null;
  city?: string | null;
  technologies?: Array<{ id: number; name: string }>;
  /** «Відкрито до…» status; empty or missing hides the line. */
  openTo?: readonly string[] | null;
  /** A sample portfolio, not a real person: labelled, no rating, no «open to». */
  isDemo?: boolean;
};

export default function CreatorCard({
  creator,
  dictionary,
}: {
  creator: CreatorCardData;
  dictionary: Pick<Dictionary, "common" | "openTo">;
}) {
  const name = creator.name || creator.username || dictionary.common.creator;
  const openToList = creator.isDemo
    ? null
    : formatOpenToList(creator.openTo ?? [], dictionary.openTo.phrases);

  return (
    <LocalizedLink
      href={`/u/${creator.username}`}
      className="group block rounded-3xl app-card p-5 transition hover:-translate-y-0.5 hover:border-[color:var(--foreground)]"
    >
      <div className="flex items-start gap-4">
        <div className="relative h-[72px] w-[72px] shrink-0 overflow-hidden rounded-2xl border app-border app-surface-muted shadow-sm">
          {creator.avatar_url ? (
            <OptimizedImage
              src={creator.avatar_url}
              alt={name}
              fill
              sizes="72px"
              className="object-cover"
            />
          ) : (
            <span className="font-display flex h-full w-full items-center justify-center text-2xl font-medium text-[color:var(--foreground)]">
              {name.slice(0, 1).toUpperCase()}
            </span>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
          <div className="min-w-0">
            <h3 className="font-display truncate text-lg font-semibold tracking-tight text-[color:var(--foreground)]">
              {name}
            </h3>
            <p className="mt-0.5 truncate text-sm app-muted">
              @{creator.username || dictionary.common.creator.toLowerCase()}
            </p>
          </div>

          {creator.isDemo ? (
            <span className="shrink-0 self-start whitespace-nowrap rounded-full border app-border px-3 py-1 text-xs font-semibold app-muted">
              {dictionary.common.demo}
            </span>
          ) : typeof creator.score === "number" && (
            <span className="font-display shrink-0 self-start whitespace-nowrap rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand-on-soft">
              {formatScore(creator.score, dictionary.common)}
            </span>
          )}
        </div>
      </div>

      {creator.headline && (
        <p className="mt-4 line-clamp-2 text-sm leading-6 app-muted">
          {creator.headline}
        </p>
      )}

      {openToList && (
        <p className="mt-3 flex items-center gap-2 text-sm font-medium text-[color:var(--foreground)]">
          <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
          <span className="line-clamp-1">
            {dictionary.openTo.badge.replace("{list}", openToList)}
          </span>
        </p>
      )}

      {(creator.categoryName || creator.countryName || creator.city) && (
        <div className="mt-4 flex flex-wrap gap-2">
          {creator.categoryName && (
            <span className="rounded-full app-panel px-3 py-1 text-xs app-muted">
              {creator.categoryName}
            </span>
          )}
          {(creator.city || creator.countryName) && (
            <span className="rounded-full app-panel px-3 py-1 text-xs app-muted">
              {[creator.city, creator.countryName].filter(Boolean).join(", ")}
            </span>
          )}
        </div>
      )}

      {creator.technologies && creator.technologies.length > 0 && (
        <div className="mt-4 hidden flex-wrap gap-2 sm:flex">
          {creator.technologies.slice(0, 3).map((technology) => (
            <span
              key={technology.id}
              className="rounded-full border border-[color:var(--border)] px-3 py-1 text-xs text-[color:var(--foreground)]"
            >
              {technology.name}
            </span>
          ))}
        </div>
      )}
    </LocalizedLink>
  );
}

import "server-only";

import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getCreatorRatings, getProjectRatings } from "@/lib/db/leaderboards";
import type { ProjectKind } from "@/lib/projects";
import { loadAcceptedCoAuthorsMap } from "@/lib/db/co-authors";
import { loadDemoUserIds } from "@/lib/db/demo-profiles";
import { loadListedUserIds } from "@/lib/db/listed-profiles";
import { createPublicReadOnlyClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/supabase/current-user";
import { loadViewerAffinity } from "@/lib/db/affinity";
import { normalizeOpenTo } from "@/lib/open-to";
import {
  composeRelevance,
  facetRelevance,
  getProfileRelevanceScore,
  getProjectRelevanceScore,
  normalizePage,
  normalizePerPage,
  normalizeSort,
  pageOffset,
  profileComparator,
  profileRichness,
  projectComparator,
  projectRichness,
  qualityBlend,
} from "@/lib/search-ranking";
import {
  hasUsableAffinity,
  personalScore,
  scoreProfileAffinity,
  scoreProjectAffinity,
  type ViewerAffinity,
} from "@/lib/personalization";

type ProjectRow = {
  id: string;
  title: string;
  slug: string | null;
  description: string | null;
  score: number | null;
  cover_url: string | null;
  project_status: string | null;
  owner_id: string;
  created_at: string | null;
  moderation_status: string | null;
  kind: string | null;
  kind_metadata: Record<string, unknown> | null;
  role: string | null;
  team_size: number | null;
  project_url: string | null;
  repository_url: string | null;
  started_on: string | null;
  completed_on: string | null;
  problem: string | null;
  solution: string | null;
  results: string | null;
};

type ProfileRow = {
  id: string;
  user_id: string;
  username: string | null;
  name: string | null;
  headline: string | null;
  avatar_url: string | null;
  country_id: number | null;
  city: string | null;
  category_id: number | null;
  experience_level: string | null;
  open_to: string[] | null;
  work_formats: string[] | null;
  moderation_status: string | null;
  score: number | null;
  created_at: string | null;
};

type ProjectSkillRow = {
  project_id: string;
  skill_id: number;
  skills: { name?: string | null } | Array<{ name?: string | null }> | null;
};

type ProfileSkillRow = {
  profile_id: string;
  skill_id: number;
  skills: { name?: string | null } | Array<{ name?: string | null }> | null;
};

type ProfileLanguageRow = {
  profile_id: string;
  language_id: number | null;
};

type CountryRow = {
  id: number;
  name: string;
};

type CategoryRow = {
  id: number;
  name: string;
};

/**
 * Already-parsed discovery search input. The `/api/search` route parses the
 * URLSearchParams into this shape; server components building an initial
 * (SSR) result set construct it directly.
 */
export type DiscoverySearchParams = {
  q?: string;
  scope?: string;
  sort?: string;
  countryId?: number | null;
  categoryId?: number | null;
  skillIds?: number[];
  languageIds?: number[];
  experienceLevel?: string | null;
  /** «Відкрито до…»; any of them matches. */
  openTo?: string[];
  workFormats?: string[];
  projectStatus?: string | null;
  projectKind?: ProjectKind | null;
  hasMedia?: boolean;
  hasAvatar?: boolean;
  minScore?: number | null;
  maxScore?: number | null;
  page?: number | null;
  perPage?: number | null;
};

function getRelationName(
  relation: { name?: string | null } | Array<{ name?: string | null }> | null,
) {
  if (Array.isArray(relation)) {
    return relation[0]?.name || null;
  }

  return relation?.name || null;
}

type Rangeable<T> = {
  range: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
};

/**
 * Fetch every row matching an `in(ids)` lookup without hitting two silent
 * limits: the request-URL length (chunk the id list) and PostgREST's 1000-row
 * response cap (page each chunk). Both would otherwise truncate quietly once
 * the candidate set / related rows grow past a few hundred, dropping media,
 * skills or languages and skewing the results.
 */
async function fetchAllByIds<T>(
  ids: Array<string | number>,
  build: (chunk: Array<string | number>) => Rangeable<T>,
): Promise<T[]> {
  const ID_CHUNK_SIZE = 200;
  const PAGE_SIZE = 1000;
  const out: T[] = [];

  for (let i = 0; i < ids.length; i += ID_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + ID_CHUNK_SIZE);
    let from = 0;

    while (true) {
      const { data, error } = await build(chunk).range(from, from + PAGE_SIZE - 1);

      if (error) {
        // A missing lookup degrades the card (no skills chip, etc.) but must
        // not blow up the whole search response.
        break;
      }

      const rows = data ?? [];
      out.push(...rows);

      if (rows.length < PAGE_SIZE) {
        break;
      }

      from += PAGE_SIZE;
    }
  }

  return out;
}

/**
 * Core discovery search. Runs every facet filter + text query in SQL (the
 * search_projects / search_profiles RPCs) and computes the composite
 * project/creator ratings + relevance in JS, then sorts and paginates.
 *
 * The caller supplies the Supabase client so the route handler can keep its
 * per-request (cookie) client while server components seeding the SSR view
 * pass the cookie-less public read-only client (the anonymous public view that
 * Googlebot sees).
 */
export async function searchDiscovery(
  params: DiscoverySearchParams,
  supabase: SupabaseClient,
  /**
   * Behavioural profile of the signed-in visitor, from
   * `loadViewerAffinity`. Omitted (or null) for anonymous visitors, which is
   * also what SSR passes for the crawlable listing — so the public,
   * cacheable order never depends on who is looking.
   */
  viewer: ViewerAffinity | null = null,
) {
  const q = (params.q || "").trim().toLowerCase();
  const scope = params.scope || "all";
  const sort = params.sort || "relevance";
  const countryId = params.countryId ?? null;
  const categoryId = params.categoryId ?? null;
  const skillIds = params.skillIds ?? [];
  const languageIds = params.languageIds ?? [];
  const experienceLevel = params.experienceLevel ?? null;
  const openTo = normalizeOpenTo(params.openTo);
  const workFormats = params.workFormats ?? [];
  const projectStatus = params.projectStatus ?? null;
  const projectKind = params.projectKind ?? null;
  const hasMedia = params.hasMedia ?? false;
  const hasAvatar = params.hasAvatar ?? false;
  const minScore = params.minScore ?? null;
  const maxScore = params.maxScore ?? null;
  const perPage = normalizePerPage(params.perPage ?? null);
  const page = normalizePage(params.page ?? null);

  // "For you" needs a viewer with enough recorded behaviour to rank on; below
  // that threshold the affinity is noise, so the request degrades to the
  // impersonal relevance order rather than shuffling the page on a single
  // remembered click.
  const personalized = hasUsableAffinity(viewer);
  const requestedSort = normalizeSort(sort);
  const activeSort =
    requestedSort === "forYou" && !personalized ? "relevance" : requestedSort;
  const hasQuery = q.length > 0;
  const nowMs = Date.now();

  // Candidate ordering for the SQL pre-filter: newest rows for the "newest"
  // sort, otherwise the highest-scoring rows, so that capping the candidate set
  // never drops the rows most likely to surface on the first pages.
  const candidateOrder = activeSort === "newest" ? "newest" : "score";
  // Generous cap on the (correctly filtered) candidate set. The composite
  // project rating + relevance are still computed in JS over these candidates.
  const CANDIDATE_LIMIT = 1000;

  // All facet filters + the text query run in SQL (search_projects /
  // search_profiles RPCs), so the candidate set is correctly filtered before
  // the JS rating/relevance/sort step — no more "filter the first 200 rows"
  // bug. Profile score min/max is on the persisted Wilson score (SQL); project
  // min/max is on the composite rating and is applied in JS below. Both entities
  // are always queried so the inactive tab's `totals` count stays accurate; the
  // response zeroes the array the active scope does not need.
  const [projectsResponse, profilesResponse, creatorRatings, projectRatings, demoUserIds, listedUserIds] = await Promise.all([
    supabase
      .rpc("search_projects", {
        p_q: q || null,
        p_kind: projectKind,
        p_project_status: projectStatus,
        p_skill_ids: skillIds.length > 0 ? skillIds : null,
        p_has_media: hasMedia,
        p_order: candidateOrder,
        p_limit: CANDIDATE_LIMIT,
      })
      .select(
        "id, title, slug, description, score, cover_url, project_status, owner_id, created_at, kind, kind_metadata, role, team_size, project_url, repository_url, started_on, completed_on, problem, solution, results",
      ),
    supabase
      .rpc("search_profiles", {
        p_q: q || null,
        p_country_id: countryId,
        p_category_id: categoryId,
        p_skill_ids: skillIds.length > 0 ? skillIds : null,
        p_language_ids: languageIds.length > 0 ? languageIds : null,
        p_experience_level: experienceLevel,
        p_open_to: openTo.length > 0 ? openTo : null,
        p_work_formats: workFormats.length > 0 ? workFormats : null,
        p_has_avatar: hasAvatar,
        // Rating min/max for profiles is applied in JS below against the
        // composite creator rating (the value shown on cards and used to
        // sort), not the persisted Wilson-only profiles.score — so the SQL
        // pre-filter must not narrow on that column.
        p_min_score: null,
        p_max_score: null,
        p_order: candidateOrder,
        p_limit: CANDIDATE_LIMIT,
      })
      .select(
        "id, user_id, username, name, headline, avatar_url, country_id, city, category_id, experience_level, open_to, work_formats, score, created_at",
      ),
    // Composite all-time creator + project ratings keyed by id — the exact
    // values the homepage leaderboard shows. Sharing the leaderboard cache
    // means search rows carry the same rating as /home and cost nothing extra,
    // and we no longer refetch every candidate's votes to recompute it here.
    getCreatorRatings(),
    getProjectRatings(),
    loadDemoUserIds(supabase),
    loadListedUserIds(supabase),
  ]);

  const rawProjects = (projectsResponse.data || []) as ProjectRow[];
  // People are listed only once they have published work (the listing bar);
  // an empty profile is still reachable by its link.
  const rawProfiles = ((profilesResponse.data || []) as ProfileRow[]).filter(
    (profile) => !listedUserIds || listedUserIds.has(profile.user_id),
  );
  const projectOwnerIds = [...new Set(rawProjects.map((project) => project.owner_id))];
  const profileIds = rawProfiles.map((profile) => profile.id);
  const projectIds = rawProjects.map((project) => project.id);
  const countryIds = [...new Set(rawProfiles.map((profile) => profile.country_id).filter(Boolean))] as number[];
  const categoryIds = [...new Set(rawProfiles.map((profile) => profile.category_id).filter(Boolean))] as number[];

  // Related rows for display / relevance. Project vote totals and media
  // recency are NOT fetched here anymore: the rating shown and sorted on comes
  // straight from the leaderboard's composite `projectRatings` map (same as
  // creators), so votes never need to be paged into this request. Everything
  // below is chunked + paged (fetchAllByIds) so nothing truncates at scale.
  const [
    ownerProfiles,
    projectSkills,
    profileSkills,
    profileLanguages,
    media,
    countries,
    categories,
  ] = await Promise.all([
    fetchAllByIds<{ user_id: string; username: string | null; name: string | null }>(
      projectOwnerIds,
      (chunk) =>
        supabase
          .from("profiles")
          .select("user_id, username, name")
          .in("user_id", chunk) as unknown as Rangeable<{
          user_id: string;
          username: string | null;
          name: string | null;
        }>,
    ),
    fetchAllByIds<ProjectSkillRow>(
      projectIds,
      (chunk) =>
        supabase
          .from("project_skills")
          .select(`project_id, skill_id, skills ( name )`)
          .in("project_id", chunk) as unknown as Rangeable<ProjectSkillRow>,
    ),
    fetchAllByIds<ProfileSkillRow>(
      profileIds,
      (chunk) =>
        supabase
          .from("profile_skills")
          .select(`profile_id, skill_id, skills ( name )`)
          .in("profile_id", chunk) as unknown as Rangeable<ProfileSkillRow>,
    ),
    fetchAllByIds<ProfileLanguageRow>(
      profileIds,
      (chunk) =>
        supabase
          .from("profile_languages")
          .select("profile_id, language_id")
          .in("profile_id", chunk) as unknown as Rangeable<ProfileLanguageRow>,
    ),
    fetchAllByIds<{ project_id: string }>(
      projectIds,
      (chunk) =>
        supabase
          .from("project_media")
          .select("project_id")
          .in("project_id", chunk) as unknown as Rangeable<{ project_id: string }>,
    ),
    fetchAllByIds<CountryRow>(
      countryIds,
      (chunk) =>
        supabase
          .from("countries")
          .select("id, name")
          .in("id", chunk) as unknown as Rangeable<CountryRow>,
    ),
    fetchAllByIds<CategoryRow>(
      categoryIds,
      (chunk) =>
        supabase
          .from("profile_categories")
          .select("id, name")
          .in("id", chunk) as unknown as Rangeable<CategoryRow>,
    ),
  ]);

  const ownerMap = new Map<string, { username: string | null; name: string | null }>();
  for (const row of ownerProfiles) {
    ownerMap.set(row.user_id, {
      username: row.username,
      name: row.name,
    });
  }

  const projectSkillsMap = new Map<string, Array<{ id: number; name: string }>>();
  for (const row of projectSkills) {
    const name = getRelationName(row.skills);

    if (!name) {
      continue;
    }

    const existing = projectSkillsMap.get(row.project_id) || [];
    existing.push({ id: row.skill_id, name });
    projectSkillsMap.set(row.project_id, existing);
  }

  const profileSkillsMap = new Map<string, Array<{ id: number; name: string }>>();
  for (const row of profileSkills) {
    const name = getRelationName(row.skills);

    if (!name) {
      continue;
    }

    const existing = profileSkillsMap.get(row.profile_id) || [];
    existing.push({ id: row.skill_id, name });
    profileSkillsMap.set(row.profile_id, existing);
  }

  const profileLanguageIdsMap = new Map<string, number[]>();
  for (const row of profileLanguages) {
    if (!row.language_id) {
      continue;
    }

    const existing = profileLanguageIdsMap.get(row.profile_id) || [];
    existing.push(row.language_id);
    profileLanguageIdsMap.set(row.profile_id, existing);
  }

  const mediaCountByProject = new Map<string, number>();
  for (const row of media) {
    mediaCountByProject.set(
      row.project_id,
      (mediaCountByProject.get(row.project_id) || 0) + 1,
    );
  }

  const countryMap = new Map<number, string>();
  for (const row of countries) {
    countryMap.set(row.id, row.name);
  }

  const categoryMap = new Map<number, string>();
  for (const row of categories) {
    categoryMap.set(row.id, row.name);
  }

  let projects = rawProjects
    .map((project) => {
      const owner = ownerMap.get(project.owner_id);
      const technologies = projectSkillsMap.get(project.id) || [];
      const mediaCount = mediaCountByProject.get(project.id) || 0;

      // Rating shown + sorted on is the leaderboard's composite all-time rating
      // (community trust + completeness + media + tech + freshness), looked up
      // from the shared cache so it always equals the /home and /top-* value.
      // Falls back to the persisted Wilson score for a freshly published
      // project not yet in the current leaderboard snapshot.
      const rating = projectRatings[project.id] ?? project.score ?? 0;

      // Relevance is text match + how many of the selected facets this row
      // actually satisfies + a 0..1 quality tail. With no query and no facets
      // only the tail remains, which is what keeps the default listing
      // distinct from the plain "by rating" order.
      const quality = qualityBlend(
        {
          score: rating,
          createdAt: project.created_at,
          richness: projectRichness({
            hasCover: Boolean(project.cover_url),
            mediaCount,
            descriptionLength: project.description?.length ?? 0,
            technologyCount: technologies.length,
          }),
        },
        nowMs,
      );

      const relevance = composeRelevance({
        text: getProjectRelevanceScore(
          {
            title: project.title,
            description: project.description,
            ownerName: owner?.name ?? null,
            ownerUsername: owner?.username ?? null,
            technologies: technologies.map((item) => item.name),
          },
          q,
        ),
        facet: facetRelevance({
          selectedSkillIds: skillIds,
          entitySkillIds: technologies.map((item) => item.id),
        }),
        quality,
      });

      return {
        ...project,
        slug: project.slug || "",
        // A demo profile's sample work carries no rating.
        score: demoUserIds.has(project.owner_id) ? null : rating,
        ownerName: owner?.name ?? null,
        ownerUsername: owner?.username ?? null,
        coAuthorNames: [] as string[],
        technologies,
        mediaCount,
        relevance,
        quality,
        affinity:
          personalized && viewer
            ? scoreProjectAffinity(
                {
                  id: project.id,
                  ownerUserId: project.owner_id,
                  kind: project.kind,
                  skillIds: technologies.map((item) => item.id),
                },
                viewer,
              )
            : 0,
        personal: 0,
      };
    })
    .filter((project) => Boolean(project.slug))
    .filter((project) => {
      // Facet + text filters (status, kind, skills, hasMedia, q) run in SQL via
      // search_projects. Only the composite-rating range is applied here,
      // because that rating comes from the leaderboard map (not the SQL score).
      if (typeof minScore === "number" && (project.score ?? 0) < minScore) {
        return false;
      }

      if (typeof maxScore === "number" && (project.score ?? 0) > maxScore) {
        return false;
      }

      return true;
    });

  // Co-author display names (owner excluded) for the project cards.
  if (projects.length > 0) {
    const projectCoAuthors = await loadAcceptedCoAuthorsMap(
      supabase,
      "project",
      projects.map((project) => project.id),
    );
    for (const project of projects) {
      project.coAuthorNames = (projectCoAuthors.get(project.id) ?? [])
        .map((author) => author.name || author.username || "")
        .filter(Boolean);
    }
  }

  let users = rawProfiles
    .map((profile) => {
      const technologies = profileSkillsMap.get(profile.id) || [];
      const countryName = profile.country_id ? countryMap.get(profile.country_id) || null : null;
      const categoryName = profile.category_id ? categoryMap.get(profile.category_id) || null : null;
      const languageIds = profileLanguageIdsMap.get(profile.id) || [];

      // Use the composite leaderboard rating (completeness + portfolio +
      // community trust + production + tech + freshness + badges) instead of
      // the persisted Wilson-only profiles.score, so the card rating and the
      // "sort by rating" order match the homepage leaderboard. Falls back to
      // the persisted score if the leaderboard map is unavailable.
      const rating = creatorRatings[profile.id] ?? profile.score ?? 0;

      const quality = qualityBlend(
        {
          score: rating,
          createdAt: profile.created_at,
          richness: profileRichness({
            hasAvatar: Boolean(profile.avatar_url),
            headlineLength: profile.headline?.length ?? 0,
            technologyCount: technologies.length,
            hasLocation: Boolean(profile.country_id || profile.city),
          }),
        },
        nowMs,
      );

      const relevance = composeRelevance({
        text: getProfileRelevanceScore(
          {
            username: profile.username || "",
            name: profile.name,
            headline: profile.headline,
            technologies: technologies.map((item) => item.name),
            countryName,
          },
          q,
        ),
        facet: facetRelevance({
          selectedSkillIds: skillIds,
          entitySkillIds: technologies.map((item) => item.id),
        }),
        quality,
      });

      const isDemo = demoUserIds.has(profile.user_id);

      return {
        ...profile,
        username: profile.username || "",
        // A demo profile carries no rating: it is a sample, not a competitor.
        score: isDemo ? null : rating,
        isDemo,
        technologies,
        countryName,
        categoryName,
        languageIds,
        relevance,
        quality,
        affinity:
          personalized && viewer
            ? scoreProfileAffinity(
                {
                  profileId: profile.id,
                  userId: profile.user_id,
                  categoryId: profile.category_id,
                  countryId: profile.country_id,
                  skillIds: technologies.map((item) => item.id),
                  languageIds,
                },
                viewer,
              )
            : 0,
        personal: 0,
      };
    })
    .filter((profile) => {
      // Rating range filters against the composite rating set above (matching
      // the value shown on the card), mirroring how project min/max is applied.
      if (typeof minScore === "number" && (profile.score ?? 0) < minScore) {
        return false;
      }

      if (typeof maxScore === "number" && (profile.score ?? 0) > maxScore) {
        return false;
      }

      return true;
    });

  const totals = {
    projects: projects.length,
    users: users.length,
  };

  // Relevance is an open-ended sum, so it has to be normalised against the
  // strongest row in *this* result set before it can be blended with the 0..1
  // affinity and quality terms. Done here, after filtering, because the
  // maximum depends on which rows survived.
  if (activeSort === "forYou") {
    applyPersonalScores(projects, hasQuery);
    applyPersonalScores(users, hasQuery);
  }

  // `totals` above holds the full filtered counts; here we return just the
  // requested page so the client can render numbered pagination.
  const offset = pageOffset(page, perPage);
  // Real people first, whatever the sort: demo profiles and their projects
  // fill in after them.
  const byProject = projectComparator(activeSort);
  const byProfile = profileComparator(activeSort);
  const isDemoOwned = (project: { owner_id: string }) =>
    Number(demoUserIds.has(project.owner_id));
  projects = projects
    .sort((a, b) => isDemoOwned(a) - isDemoOwned(b) || byProject(a, b))
    .slice(offset, offset + perPage);
  users = users
    .sort((a, b) => Number(a.isDemo) - Number(b.isDemo) || byProfile(a, b))
    .slice(offset, offset + perPage);

  return {
    projects: scope === "creators" ? [] : projects,
    users: scope === "projects" ? [] : users,
    totals,
    /**
     * Whether this response was actually personalised. The UI uses it to label
     * the listing honestly instead of promising a tailored order it did not
     * get (anonymous visitor, or too little recorded behaviour to rank on).
     */
    personalized: activeSort === "forYou",
  };
}

/** Fills in the `personal` blend each "for you" comparator sorts on. */
function applyPersonalScores(
  rows: Array<{
    relevance: number;
    quality: number;
    affinity: number;
    personal: number;
  }>,
  hasQuery: boolean,
) {
  const maxRelevance = rows.reduce(
    (max, row) => (row.relevance > max ? row.relevance : max),
    0,
  );

  for (const row of rows) {
    row.personal = personalScore({
      affinity: row.affinity,
      quality: row.quality,
      relevanceNorm: maxRelevance > 0 ? row.relevance / maxRelevance : 0,
      hasQuery,
    });
  }
}

/** New public work reaches the anonymous listing within this window. */
const PUBLIC_DISCOVERY_REVALIDATE_SECONDS = 300;

// The anonymous result depends only on the search params, so every guest (and
// Googlebot) asking the same thing shares one read. A failure throws instead
// of returning null, so it is never cached.
const readPublicDiscovery = unstable_cache(
  async (params: DiscoverySearchParams) => {
    const supabase = createPublicReadOnlyClient();

    if (!supabase) {
      throw new Error("The public Supabase client is not configured");
    }

    return searchDiscovery(params, supabase);
  },
  ["public-discovery-v1"],
  { revalidate: PUBLIC_DISCOVERY_REVALIDATE_SECONDS, tags: ["discovery"] },
);

/**
 * SSR seed for the discovery pages: runs the default first-page query through
 * the cookie-less public read-only client (the anonymous view Googlebot sees).
 * Returns null when the public client is unavailable or the query fails, so the
 * caller falls back to the client-only render instead of erroring the page.
 */
export async function getInitialDiscoveryResults(params: DiscoverySearchParams) {
  try {
    return await readPublicDiscovery(params);
  } catch {
    return null;
  }
}

/**
 * SSR seed for `/projects` and `/talents`, personalised when it can be.
 *
 * A signed-in visitor with enough recorded behaviour gets a "for you" ordering
 * rendered on the server, so the tailored list *is* the first paint — no
 * re-shuffle after hydration. Everyone else (including Googlebot) falls
 * through to the anonymous read-only path, which keeps the crawlable listing
 * identical for every anonymous request.
 *
 * Returns the sort that was actually used so the client can start its state
 * on that value; if it started on "relevance" while the server had ranked
 * "forYou", the dropdown would contradict the list it labels.
 */
export async function getDiscoverySeed(params: DiscoverySearchParams) {
  const user = await getCurrentUser();

  if (user) {
    try {
      const supabase = await createClient();
      const affinity = await loadViewerAffinity(supabase, user.id);

      if (hasUsableAffinity(affinity)) {
        const results = await searchDiscovery(
          { ...params, sort: "forYou" },
          supabase,
          affinity,
        );

        if (results.personalized) {
          return { results, sort: "forYou" as const, canPersonalize: true };
        }
      }
    } catch {
      // Fall through to the anonymous seed — a personalisation failure must
      // never cost the visitor their results.
    }
  }

  return {
    results: await getInitialDiscoveryResults(params),
    sort: "relevance" as const,
    canPersonalize: Boolean(user),
  };
}

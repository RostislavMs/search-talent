import { unstable_cache } from "next/cache";
import { cache } from "react";
import { getLatestPublicArticles } from "@/lib/db/articles";
import {
  getLeaderboards,
  LEADERBOARDS_CACHE_REVALIDATE_SECONDS,
  LEADERBOARDS_CACHE_TAG,
} from "@/lib/db/leaderboards";
import { loadAcceptedCoAuthorsMap } from "@/lib/db/co-authors";
import {
  pickHeroExample,
  toExampleTheme,
  type ExampleCandidate,
  type ExampleProject,
  type HeroExamplePortfolio,
} from "@/lib/home-example";
import { loadBlocklistedProjectIds } from "@/lib/db/moderation-actions";
import { slugifySegment } from "@/lib/marketing-content";
import { normalizeProfileSettings } from "@/lib/profile-presentation";
import { createAdminClient, createPublicReadOnlyClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * The skill, type and role directories behind /projects, /talents, the facet
 * pages and the sitemap. They hold only names and counts that change when work
 * is published, so every request within the window shares one read.
 */
const DIRECTORY_REVALIDATE_SECONDS = 600;
const DIRECTORIES_CACHE_TAG = "directories";

/**
 * A failed read throws inside the cache, so it is never stored, and reaches
 * the caller as an empty list — an empty directory cached for ten minutes would
 * turn every facet page into a 404.
 */
function cachedDirectory<Args extends unknown[], Item>(
  read: (...args: Args) => Promise<Item[]>,
  key: string,
) {
  const cached = unstable_cache(read, [key], {
    revalidate: DIRECTORY_REVALIDATE_SECONDS,
    tags: [DIRECTORIES_CACHE_TAG],
  });

  return async (...args: Args): Promise<Item[]> => {
    try {
      return await cached(...args);
    } catch (error) {
      console.error(`[marketing] ${key} unavailable:`, error);
      return [];
    }
  };
}

async function getPublicReadClient() {
  const publicClient = createPublicReadOnlyClient();

  if (publicClient) {
    return publicClient;
  }

  return await createClient();
}

export async function getPopularTechnologies(limit = 20) {
  const supabase = await getPublicReadClient();
  // Combined project + profile skill popularity, aggregated in SQL.
  const { data } = await supabase
    .from("skill_directory_stats")
    .select("id, name, combined_count")
    .order("combined_count", { ascending: false })
    .order("name", { ascending: true })
    .limit(limit);

  return ((data || []) as Array<{ id: number; name: string; combined_count: number }>).map(
    (skill) => ({ id: skill.id, name: skill.name, count: skill.combined_count }),
  );
}

export async function getFeaturedTalents(limit = 8) {
  const leaderboards = await getLeaderboards();

  return leaderboards.creators.all.slice(0, limit).map((creator) => ({
    username: creator.username,
    name: creator.name,
    headline: creator.headline,
    avatar_url: creator.avatar_url,
  }));
}

export async function getLatestArticles(limit = 6, locale?: string | null) {
  try {
    return await getLatestPublicArticles(limit, locale ?? null);
  } catch (error) {
    console.error("[marketing] latest articles unavailable:", error);
    return [];
  }
}

/** Enough rows to cover every candidate's pinned and newest work. */
const EXAMPLE_PROJECT_ROWS = 200;

async function loadHeroExample(): Promise<HeroExamplePortfolio | null> {
  const supabase = createPublicReadOnlyClient();
  if (!supabase) {
    return null;
  }

  const leaderboards = await getLeaderboards();
  const ranked = [...leaderboards.creators.all, ...(leaderboards.freshCreators ?? [])];
  const seen = new Set<string>();
  const rankedUnique = ranked.filter((creator) => {
    if (seen.has(creator.id)) {
      return false;
    }
    seen.add(creator.id);
    return true;
  });

  if (rankedUnique.length === 0) {
    return null;
  }

  const { data: profileRows, error: profileError } = await supabase
    .from("profiles")
    .select("id, user_id, profile_visibility, profile_categories(name)")
    .in(
      "id",
      rankedUnique.map((creator) => creator.id),
    );

  if (profileError) {
    console.error("[marketing] hero example unavailable:", profileError.message);
    return null;
  }

  type ProfileRow = {
    id: string;
    user_id: string;
    profile_visibility: unknown;
    profile_categories: { name: string | null } | Array<{ name: string | null }> | null;
  };
  const profileById = new Map(
    ((profileRows || []) as ProfileRow[]).map((row) => [row.id, row]),
  );
  const candidates: ExampleCandidate[] = rankedUnique.flatMap((creator) => {
    const row = profileById.get(creator.id);
    if (!row) {
      return [];
    }
    const category = Array.isArray(row.profile_categories)
      ? row.profile_categories[0]
      : row.profile_categories;
    return [
      {
        profileId: creator.id,
        userId: row.user_id,
        username: creator.username,
        name: creator.name,
        headline: creator.headline,
        avatarUrl: creator.avatar_url,
        categoryName: category?.name ?? null,
        rating: creator.rating,
        projectCount: creator.projectCount,
        // The same resolution the profile page applies, so the miniature shows
        // the author's real styling.
        theme: toExampleTheme(normalizeProfileSettings(row.profile_visibility).presentation),
      },
    ];
  });
  const userIds = candidates.map((candidate) => candidate.userId);

  if (userIds.length === 0) {
    return null;
  }

  // Admins are only readable with the service key; without it the hero simply
  // does not push them down the list.
  const admin = createAdminClient();
  const [projectsResponse, adminsResponse] = await Promise.all([
    supabase
      .from("projects")
      .select("id, owner_id, title, slug, description, cover_url, kind")
      .in("owner_id", userIds)
      .eq("status", "published")
      .eq("moderation_status", "approved")
      .order("is_pinned", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(EXAMPLE_PROJECT_ROWS),
    admin
      ? admin.from("platform_admins").select("user_id").in("user_id", userIds)
      : Promise.resolve({ data: [] as Array<{ user_id: string }>, error: null }),
  ]);

  if (projectsResponse.error) {
    console.error(
      "[marketing] hero example projects unavailable:",
      projectsResponse.error.message,
    );
    return null;
  }

  const projectRows = (projectsResponse.data || []) as Array<{
    id: string;
    owner_id: string;
    title: string;
    slug: string | null;
    description: string | null;
    cover_url: string | null;
    kind: string | null;
  }>;
  // Same text check as the leaderboards: the hero never shows a project the
  // blocklist would catch.
  const blocklisted = await loadBlocklistedProjectIds(
    supabase,
    projectRows.map((row) => row.id),
  );

  const projects: ExampleProject[] = projectRows
    .filter((row) => !blocklisted.has(row.id))
    .map((row) => ({
      id: row.id,
      ownerId: row.owner_id,
      title: row.title,
      slug: row.slug,
      coverUrl: row.cover_url,
      kind: row.kind,
    }));

  const adminUserIds = new Set(
    ((adminsResponse.data || []) as Array<{ user_id: string }>).map((row) => row.user_id),
  );

  return pickHeroExample({ candidates, projects, adminUserIds });
}

/**
 * The example portfolio for the home hero: its preview card and the "See an
 * example" link both use it, so they always point at the same profile. Cached
 * with the leaderboards it is derived from.
 */
export const getHeroExamplePortfolio = unstable_cache(
  loadHeroExample,
  ["hero-example-portfolio-v2"],
  {
    revalidate: LEADERBOARDS_CACHE_REVALIDATE_SECONDS,
    tags: [LEADERBOARDS_CACHE_TAG],
  },
);

export type TechnologyDirectoryItem = {
  id: number;
  name: string;
  slug: string;
  count: number;
};

/**
 * Technology directory scoped to projects only, with each count being the
 * number of public (approved + published) projects that list the skill.
 * Powers the /projects/tag landing pages and the "browse by technology"
 * section. `getPopularTechnologies` counts projects + profiles combined,
 * which would surface profile-only skills that have zero matching projects.
 */
async function readTechnologyDirectory(
  limit?: number,
): Promise<TechnologyDirectoryItem[]> {
  const supabase = await getPublicReadClient();
  // Per-skill count of approved + published projects, aggregated in SQL.
  let query = supabase
    .from("skill_directory_stats")
    .select("id, name, project_count")
    .order("project_count", { ascending: false })
    .order("name", { ascending: true });

  if (typeof limit === "number") {
    query = query.limit(limit);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(error.message);
  }

  return ((data || []) as Array<{ id: number; name: string; project_count: number }>).map(
    (skill) => ({
      id: skill.id,
      name: skill.name,
      slug: slugifySegment(skill.name),
      count: skill.project_count,
    }),
  );
}

export const getTechnologyDirectory = cachedDirectory(
  readTechnologyDirectory,
  "technology-directory-v1",
);

// The facet pages look their term up in generateMetadata and again in the page;
// React's per-request cache turns that into one directory read.
export const getTechnologyBySlug = cache(async (techSlug: string) => {
  const items = await getTechnologyDirectory();
  return items.find((item) => item.slug === techSlug) || null;
});

/**
 * Count of public (approved + published) projects per `kind`. Powers the
 * /projects/type landing pages and the "browse by type" section. The kind
 * value is already URL-safe, so it doubles as the slug.
 */
async function readProjectKindDirectory(): Promise<
  Array<{ kind: string; count: number }>
> {
  const supabase = await getPublicReadClient();
  const { data, error } = await supabase
    .from("project_kind_directory_stats")
    .select("kind, total")
    .order("total", { ascending: false });
  if (error) {
    throw new Error(error.message);
  }

  return ((data || []) as Array<{ kind: string; total: number }>).map((row) => ({
    kind: row.kind,
    count: row.total,
  }));
}

export const getProjectKindDirectory = cachedDirectory(
  readProjectKindDirectory,
  "project-kind-directory-v1",
);

export type DirectoryCreator = {
  username: string;
  name: string | null;
  headline: string | null;
  avatarUrl: string | null;
  city: string | null;
  countryName: string | null;
  categoryName: string | null;
  score: number | null;
};

export async function getCreatorsBySkillId(
  skillId: number,
  limit = 24,
): Promise<DirectoryCreator[]> {
  const supabase = await getPublicReadClient();
  // Public creators that list the skill, with country/category names joined and
  // the page limit applied in SQL (was: fetch every matching profile, filter
  // moderation + resolve names in JS, then slice).
  const { data } = await supabase
    .from("creator_skill_directory")
    .select("username, name, headline, avatar_url, city, country_name, category_name")
    .eq("skill_id", skillId)
    .order("score", { ascending: false, nullsFirst: false })
    .limit(limit);

  return ((data || []) as Array<{
    username: string;
    name: string | null;
    headline: string | null;
    avatar_url: string | null;
    city: string | null;
    country_name: string | null;
    category_name: string | null;
  }>).map((row) => ({
    username: row.username,
    name: row.name,
    headline: row.headline,
    avatarUrl: row.avatar_url,
    city: row.city,
    countryName: row.country_name,
    categoryName: row.category_name,
    score: null,
  }));
}

export type DirectoryProject = {
  id: string;
  title: string;
  slug: string | null;
  description: string | null;
  coverUrl: string | null;
  score: number | null;
  ownerName: string | null;
  ownerUsername: string | null;
  coAuthorNames: string[];
};

export async function getProjectsBySkillId(
  skillId: number,
  limit = 24,
): Promise<DirectoryProject[]> {
  const supabase = await getPublicReadClient();
  // Approved + published projects that list the skill, with owner name/username
  // joined and the limit applied in SQL (was: fetch all matching project ids,
  // re-query with a large .in() list, then resolve owners separately).
  const { data } = await supabase
    .from("project_skill_directory")
    .select(
      "id, owner_id, title, slug, description, cover_url, score, kind, owner_name, owner_username",
    )
    .eq("skill_id", skillId)
    .order("score", { ascending: false, nullsFirst: false })
    .limit(limit);

  const items = ((data || []) as Array<{
    id: string;
    owner_id: string;
    title: string;
    slug: string | null;
    description: string | null;
    cover_url: string | null;
    score: number | null;
    kind: string | null;
    owner_name: string | null;
    owner_username: string | null;
  }>).map((row) => ({
    id: row.id,
    title: row.title,
    slug: row.slug,
    description: row.description,
    coverUrl: row.cover_url,
    score: row.score,
    kind: row.kind,
    ownerName: row.owner_name,
    ownerUsername: row.owner_username,
    coAuthorNames: [] as string[],
  }));

  const coAuthorsMap = await loadAcceptedCoAuthorsMap(
    supabase,
    "project",
    items.map((item) => item.id),
  );
  for (const item of items) {
    item.coAuthorNames = (coAuthorsMap.get(item.id) ?? [])
      .map((author) => author.name || author.username || "")
      .filter(Boolean);
  }

  return items;
}

/**
 * Skill directory scoped to talents only, with each count being the number of
 * public profiles that list the skill. Used by the /talents/skill landing
 * pages and the "browse by skill" section. Only public (listed username +
 * public moderation status) profiles are counted, so a skill that exists only
 * on hidden profiles never surfaces an empty page.
 */
async function readTalentSkillDirectory(): Promise<
  TechnologyDirectoryItem[]
> {
  const supabase = await getPublicReadClient();
  // Per-skill count of public profiles, aggregated in SQL.
  const { data, error } = await supabase
    .from("skill_directory_stats")
    .select("id, name, profile_count")
    .order("profile_count", { ascending: false })
    .order("name", { ascending: true });
  if (error) {
    throw new Error(error.message);
  }

  return ((data || []) as Array<{ id: number; name: string; profile_count: number }>).map(
    (skill) => ({
      id: skill.id,
      name: skill.name,
      slug: slugifySegment(skill.name),
      count: skill.profile_count,
    }),
  );
}

export const getTalentSkillDirectory = cachedDirectory(
  readTalentSkillDirectory,
  "talent-skill-directory-v1",
);

export const getTalentSkillBySlug = cache(async (skillSlug: string) => {
  const items = await getTalentSkillDirectory();
  return items.find((item) => item.slug === skillSlug) || null;
});

export type ProfileCategoryDirectoryItem = {
  id: number;
  name: string;
  slug: string;
  count: number;
};

/**
 * Profile categories (a.k.a. roles/directions) with a slugified name and a
 * count of public talents in each. Powers the /talents/role/[role] pages.
 * Categories carry no slug column in the DB, so we derive one from the name
 * the same way technologies do.
 */
async function readProfileCategoryDirectory(): Promise<
  ProfileCategoryDirectoryItem[]
> {
  const supabase = await getPublicReadClient();
  // Per-category count of public talents, aggregated in SQL.
  const { data, error } = await supabase
    .from("profile_category_directory_stats")
    .select("id, name, total")
    .order("name", { ascending: true });
  if (error) {
    throw new Error(error.message);
  }

  return ((data || []) as Array<{ id: number; name: string; total: number }>).map(
    (category) => ({
      id: category.id,
      name: category.name,
      slug: slugifySegment(category.name),
      count: category.total,
    }),
  );
}

export const getProfileCategoryDirectory = cachedDirectory(
  readProfileCategoryDirectory,
  "profile-category-directory-v1",
);

export const getProfileCategoryBySlug = cache(async (categorySlug: string) => {
  const items = await getProfileCategoryDirectory();
  return items.find((item) => item.slug === categorySlug) || null;
});

export type ArticleCategoryDirectoryItem = {
  id: number;
  slug: string;
  name: string;
  nameUk: string | null;
  adminOnly: boolean;
};

export async function getArticleCategoryDirectory(): Promise<
  ArticleCategoryDirectoryItem[]
> {
  const supabase = await getPublicReadClient();
  const { data } = await supabase
    .from("article_categories")
    .select("id, slug, name, name_uk, admin_only")
    .order("name", { ascending: true });

  return ((data || []) as Array<{
    id: number;
    slug: string;
    name: string;
    name_uk: string | null;
    admin_only: boolean | null;
  }>).map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    nameUk: row.name_uk,
    adminOnly: Boolean(row.admin_only),
  }));
}

export async function getArticleCategoryBySlug(slug: string) {
  const supabase = await getPublicReadClient();
  const { data } = await supabase
    .from("article_categories")
    .select("id, slug, name, name_uk, description, admin_only")
    .eq("slug", slug)
    .maybeSingle();

  if (!data) {
    return null;
  }

  const row = data as {
    id: number;
    slug: string;
    name: string;
    name_uk: string | null;
    description: string | null;
    admin_only: boolean | null;
  };

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    nameUk: row.name_uk,
    description: row.description,
    adminOnly: Boolean(row.admin_only),
  };
}

export type HomeRecentWorkItem = {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  cover_url: string;
  kind: string | null;
  ownerName: string | null;
  ownerUsername: string | null;
};

/** How many cards the home "Recent work" grid shows (two rows of four). */
export const HOME_RECENT_WORK_SIZE = 8;
const RECENT_WORK_ROWS = 200;

/**
 * What the home page shows in place of the rankings until there is a ranking
 * worth showing (isRankingReady): recent work with a cover, a different author
 * per card first, real people before demo profiles. A second piece from the
 * same author only fills places nobody else can.
 */
async function loadHomeRecentWork(): Promise<HomeRecentWorkItem[]> {
  const supabase = createPublicReadOnlyClient();
  if (!supabase) {
    return [];
  }

  const { data, error } = await supabase
    .from("projects")
    .select("id, owner_id, title, slug, description, cover_url, kind, created_at, is_pinned")
    .eq("status", "published")
    .eq("moderation_status", "approved")
    .not("cover_url", "is", null)
    .order("is_pinned", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(RECENT_WORK_ROWS);

  if (error) {
    throw new Error(error.message);
  }

  type Row = {
    id: string;
    owner_id: string;
    title: string;
    slug: string | null;
    description: string | null;
    cover_url: string | null;
    kind: string | null;
  };
  const rows = ((data || []) as Row[]).filter((row) => row.slug && row.cover_url);
  const ownerIds = [...new Set(rows.map((row) => row.owner_id))];

  const [blocklisted, ownersResponse] = await Promise.all([
    loadBlocklistedProjectIds(
      supabase,
      rows.map((row) => row.id),
    ),
    ownerIds.length > 0
      ? supabase
          .from("profiles")
          .select("user_id, username, name, is_demo, moderation_status")
          .in("user_id", ownerIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (ownersResponse.error) {
    throw new Error(ownersResponse.error.message);
  }

  type Owner = {
    user_id: string;
    username: string | null;
    name: string | null;
    is_demo: boolean | null;
    moderation_status: string | null;
  };
  const owners = new Map(
    ((ownersResponse.data || []) as Owner[])
      .filter((owner) => owner.username && owner.moderation_status === "approved")
      .map((owner) => [owner.user_id, owner]),
  );

  const usable = rows.filter((row) => !blocklisted.has(row.id) && owners.has(row.owner_id));
  // Rows arrive pinned-then-newest, so each author's first row is their best
  // pick; a stable sort then puts real people ahead of demo profiles.
  const isDemo = (row: Row) => Number(Boolean(owners.get(row.owner_id)?.is_demo));
  const firstPicks: Row[] = [];
  const secondPicks: Row[] = [];
  const seen = new Set<string>();
  for (const row of usable) {
    (seen.has(row.owner_id) ? secondPicks : firstPicks).push(row);
    seen.add(row.owner_id);
  }
  const ordered = [
    ...firstPicks.filter((row) => !isDemo(row)),
    ...firstPicks.filter((row) => isDemo(row)),
    ...secondPicks.filter((row) => !isDemo(row)),
  ].slice(0, HOME_RECENT_WORK_SIZE);

  return ordered.map((row) => {
    const owner = owners.get(row.owner_id);
    return {
      id: row.id,
      title: row.title,
      slug: row.slug as string,
      description: row.description,
      cover_url: row.cover_url as string,
      kind: row.kind,
      ownerName: owner?.name ?? null,
      ownerUsername: owner?.username ?? null,
    };
  });
}

const getCachedHomeRecentWork = unstable_cache(loadHomeRecentWork, ["home-recent-work-v1"], {
  revalidate: LEADERBOARDS_CACHE_REVALIDATE_SECONDS,
  tags: [LEADERBOARDS_CACHE_TAG],
});

/**
 * Which of these usernames a visitor can open right now. Read with the public
 * client, so a profile moderation or the admin's demo switch has hidden is
 * simply not returned. Cached with the leaderboards, which that switch
 * refreshes. On an error every name passes: a link too many beats a home page
 * without its examples.
 */
const readVisibleUsernames = unstable_cache(
  async (usernames: string[]): Promise<string[]> => {
    const supabase = createPublicReadOnlyClient();

    if (!supabase || usernames.length === 0) {
      return usernames;
    }

    const { data, error } = await supabase
      .from("profiles")
      .select("username")
      .in("username", usernames)
      .eq("moderation_status", "approved");

    if (error) {
      console.error("[marketing] visible usernames failed:", error.message);
      return usernames;
    }

    return ((data ?? []) as { username: string | null }[])
      .map((row) => row.username)
      .filter((name): name is string => Boolean(name));
  },
  ["visible-usernames-v1"],
  { revalidate: 600, tags: [LEADERBOARDS_CACHE_TAG] },
);

export async function getVisibleUsernames(usernames: string[]): Promise<Set<string>> {
  return new Set(await readVisibleUsernames([...new Set(usernames)].sort()));
}

export async function getHomeRecentWork(): Promise<HomeRecentWorkItem[]> {
  try {
    return await getCachedHomeRecentWork();
  } catch (error) {
    console.error("[marketing] recent work unavailable:", error);
    return [];
  }
}

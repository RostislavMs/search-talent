import { isPublicModerationStatus } from "@/lib/moderation";
import { getOwnBadgeProgress, listBadgesWithProgress } from "@/lib/db/badges";
import type { BadgeKey, BadgeWithProgress } from "@/lib/constants/badges";
import {
  getProfileCompletenessBreakdown,
  type ProfileCompletenessBreakdown,
} from "@/lib/profile-completeness";
import { unstable_cache, unstable_noStore as noStore } from "next/cache";
import { cache } from "react";
import {
  normalizeProjectMediaItem,
  type ProjectMediaItem,
} from "@/lib/project-media";
import { parseProjectPath } from "@/lib/projects";
import { localizeArticleListFields } from "@/lib/articles";
import {
  excludeSectionCategories,
  getDiscussionsCategoryIds,
} from "@/lib/db/article-sections";
import type { PollFeedItem } from "@/lib/polls";
import {
  type ExperienceLevel,
  type PreferredContactMethod,
  type ProfileVisibility,
  type WorkFormat,
} from "@/lib/profile-sections";
import { normalizeOpenTo, type OpenToOption } from "@/lib/open-to";
import {
  PROFILE_PRIVATE_DETAILS_COLUMNS,
  summarizePrivateDetails,
  type ProfileContactSummary,
  type ProfilePrivateDetailsRow,
  type PublicHourlyRate,
  type PublicSalary,
} from "@/lib/profile-private";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient, createPublicReadOnlyClient } from "@/lib/supabase/admin";
import {
  loadAcceptedCoAuthorsMap,
  loadCoAuthoredContentIds,
} from "@/lib/db/co-authors";
import type { ContentAuthor } from "@/lib/co-authors";
import { getProfileVoteSummary } from "@/lib/db/profile-votes";
import { getProjectVoteSummary } from "@/lib/db/project-votes";
import { getCreatorRatings, getProjectRatings } from "@/lib/db/leaderboards";
import { isDemoUser } from "@/lib/db/demo-profiles";
import { loadListedUserIds } from "@/lib/db/listed-profiles";
import {
  applyViewerCustomizationPreference,
  normalizeProfileSettings,
  type ProfilePresentation,
} from "@/lib/profile-presentation";
import {
  RELATED_ITEMS_LIMIT,
  rankRelatedCreators,
  tallySharedSkills,
} from "@/lib/related";
import {
  buildSkillIdf,
  orderSkillsByRarity,
  selectRelated,
} from "@/lib/recommendations";
import type { ViewerAffinity } from "@/lib/personalization";
import { locales, type Locale } from "@/lib/i18n/config";
import {
  getPublicProjectBudget,
  loadProjectCompanyLinks,
  type ProjectCompanyLink,
} from "@/lib/db/project-companies";
import type { ProjectBudget } from "@/lib/project-context";

function getRelationName(
  relation: { name?: string | null } | Array<{ name?: string | null }> | null,
) {
  if (Array.isArray(relation)) {
    return relation[0]?.name || null;
  }

  return relation?.name || null;
}

// An article card needs each language version's title, excerpt and cover —
// never the bodies, which `translations` also holds and which turned a
// prolific author's profile into megabytes of reads.
const ARTICLE_CARD_TRANSLATION_COLUMNS = locales
  .flatMap((locale) => [
    `${locale}_title:translations->${locale}->>title`,
    `${locale}_excerpt:translations->${locale}->>excerpt`,
    `${locale}_cover:translations->${locale}->>cover_image_url`,
  ])
  .join(", ");

type ArticleCardTranslationRow = {
  [Key in `${Locale}_${"title" | "excerpt" | "cover"}`]?: string | null;
};

/**
 * Rebuilds the slim `translations` map localizeArticleListFields reads. A
 * version counts as present when it has a title: the body is not read here.
 */
function toArticleCardTranslations(row: ArticleCardTranslationRow) {
  const translations: Record<
    string,
    { title?: string; excerpt?: string | null; cover_image_url?: string | null }
  > = {};

  for (const locale of locales) {
    const title = row[`${locale}_title`];
    const excerpt = row[`${locale}_excerpt`] ?? null;
    const cover = row[`${locale}_cover`] ?? null;

    if (title || excerpt || cover) {
      translations[locale] = { title: title ?? undefined, excerpt, cover_image_url: cover };
    }
  }

  return translations;
}

type PublicProjectRow = {
  id: string;
  owner_id: string;
  title: string;
  slug: string | null;
  description: string | null;
  role: string | null;
  kind: string | null;
  kind_metadata: Record<string, unknown> | null;
  source_integration: Record<string, unknown> | null;
  score: number | null;
  cover_url: string | null;
  project_status: string | null;
  team_size: number | null;
  project_url: string | null;
  repository_url: string | null;
  started_on: string | null;
  completed_on: string | null;
  problem: string | null;
  solution: string | null;
  results: string | null;
  created_at: string | null;
  moderation_status: string | null;
  status: string | null;
  github_full_name: string | null;
  github_synced_at: string | null;
  github_stats: import("@/lib/constants/github").GithubProjectStats | null;
  tech_stack: string[] | null;
  github_readme: string | null;
  github_role: import("@/lib/constants/github").GithubProjectRole | null;
  github_contribution: string | null;
  github_motivation: string | null;
  github_tech_decisions: string | null;
  github_learnings: string | null;
  github_showcase_notes: string | null;
  github_production_usage: string | null;
  github_display_options:
    | Partial<import("@/lib/constants/github").GithubDisplayOptions>
    | null;
  github_auto_sync: boolean | null;
  allow_downloads: boolean | null;
  origin: string | null;
  client_name: string | null;
  client_nda: boolean | null;
};

type PublicProfileRow = {
  id: string;
  user_id: string;
  username: string | null;
  name: string | null;
  headline: string | null;
  bio: string | null;
  avatar_url: string | null;
  country_id: number | null;
  city: string | null;
  category_id: number | null;
  website: string | null;
  github: string | null;
  twitter: string | null;
  linkedin: string | null;
  behance: string | null;
  dribbble: string | null;
  artstation: string | null;
  vimeo: string | null;
  youtube: string | null;
  instagram: string | null;
  telegram_username: string | null;
  preferred_contact_method: PreferredContactMethod | null;
  experience_level: ExperienceLevel | null;
  experience_years: number | null;
  open_to: OpenToOption[];
  work_formats: WorkFormat[] | null;
  additional_info: string | null;
  profile_visibility: unknown;
  moderation_status: string | null;
  email_verified: boolean;
};

export type PublicProjectPageData = {
  project: PublicProjectRow;
  owner: {
    id: string;
    userId: string;
    username: string | null;
    name: string | null;
    headline: string | null;
    avatarUrl: string | null;
    city: string | null;
    countryName: string | null;
  } | null;
  /** Accepted co-authors (excludes the owner). Empty for solo projects. */
  coAuthors: ContentAuthor[];
  technologies: Array<{ id: number; name: string }>;
  media: ProjectMediaItem[];
  voteSummary: Awaited<ReturnType<typeof getProjectVoteSummary>>;
  // Composite project rating (0-100) — same value as the homepage / search.
  // Null when the project is not ranked yet (falls back to net votes in the UI).
  rating: number | null;
  /** Denormalized per-user view count (0 until the views migration is applied). */
  viewsCount: number;
  /** The author is a demo profile (a sample, not a real person). */
  ownerIsDemo: boolean;
  isAuthenticated: boolean;
  isOwner: boolean;
  isBookmarked: boolean;
  /** Company pages the project is on; the author also sees open requests. */
  companyLinks: ProjectCompanyLink[];
  /** Only when the author put the budget on show. */
  budget: ProjectBudget | null;
};

export type PublicProfilePageData = {
  profile: PublicProfileRow & {
    visibility: ProfileVisibility;
    presentation: ProfilePresentation;
    countryName: string | null;
    categoryName: string | null;
  };
  technologies: Array<{ id: number; name: string }>;
  languages: Array<{ id: string; name: string; level: string | null }>;
  education: Array<{
    id: string;
    institution: string | null;
    degree: string | null;
    field_of_study: string | null;
    started_on: string | null;
    completed_on: string | null;
    description: string | null;
  }>;
  certificates: Array<{
    id: string;
    title: string | null;
    issuer: string | null;
    issued_on: string | null;
    credential_url: string | null;
    file_url: string | null;
    file_name: string | null;
  }>;
  qas: Array<{
    id: string;
    question: string | null;
    answer: string | null;
  }>;
  workExperience: Array<{
    id: string;
    company_name: string | null;
    position: string | null;
    started_year: number | null;
    ended_year: number | null;
    is_current: boolean | null;
    responsibilities: string | null;
  }>;
  projects: Array<{
    id: string;
    title: string;
    slug: string | null;
    description: string | null;
    score: number | null;
    cover_url: string | null;
    is_pinned: boolean | null;
  }>;
  articles: Array<{
    id: string;
    slug: string;
    title: string;
    excerpt: string | null;
    cover_image_url: string | null;
    published_at: string | null;
    created_at: string | null;
  }>;
  badges: BadgeWithProgress[];
  completeness: ProfileCompletenessBreakdown;
  /**
   * Whether an email / phone exists. The values come only through the
   * «Зв'язатися» dialog (signed in, counted); the owner gets their own here.
   */
  contact: ProfileContactSummary;
  /** Salary expectations, when the owner chose to show them. */
  salary: PublicSalary | null;
  /** Hourly rate, "from N per hour", when the owner chose to show it. */
  hourlyRate: PublicHourlyRate | null;
  voteSummary: Awaited<ReturnType<typeof getProfileVoteSummary>>;
  // Composite creator rating (0-100) — the same value shown on the talents
  // cards and homepage leaderboard. Null when the profile is not ranked yet.
  profileRating: number | null;
  /** A sample portfolio run by the platform, not a real person. */
  isDemo: boolean;
  isAuthenticated: boolean;
  isOwner: boolean;
  isBookmarked: boolean;
  isFollowing: boolean;
};

async function loadPublicProjectPageData(
  routeValue: string,
): Promise<PublicProjectPageData | null> {
  noStore();
  const supabase = await createClient();
  const parsedRoute = parseProjectPath(routeValue);

  let projectQuery = supabase
    .from("projects")
    .select(
      "id, owner_id, title, slug, description, role, kind, kind_metadata, source_integration, score, cover_url, project_status, team_size, project_url, repository_url, started_on, completed_on, problem, solution, results, created_at, moderation_status, status, views_count, github_full_name, github_synced_at, github_stats, tech_stack, github_readme, github_role, github_contribution, github_motivation, github_tech_decisions, github_learnings, github_showcase_notes, github_production_usage, github_display_options, github_auto_sync, allow_downloads, origin, client_name, client_nda",
    )
    .limit(1);

  if (parsedRoute.id) {
    projectQuery = projectQuery.eq("id", parsedRoute.id);
  } else if (parsedRoute.slug) {
    projectQuery = projectQuery.eq("slug", parsedRoute.slug);
  } else {
    return null;
  }

  // Every read below runs in one of two rounds: the session and the project
  // first, then everything about the project at once. A chain of awaits here
  // used to cost a database round trip per step.
  const [
    {
      data: { user },
    },
    { data: project },
  ] = await Promise.all([supabase.auth.getUser(), projectQuery.maybeSingle()]);

  if (!project) {
    return null;
  }

  const typedProject = project as PublicProjectRow;
  const isOwner = user?.id === typedProject.owner_id;
  const isPublic =
    isPublicModerationStatus(typedProject.moderation_status) &&
    typedProject.status === "published";

  // A hidden project is visible only to its owner and admins; the admin check
  // is needed for that rare case only.
  if (!isPublic && !isOwner) {
    const { data: adminRecord } = user
      ? await supabase
          .from("platform_admins")
          .select("user_id")
          .eq("user_id", user.id)
          .maybeSingle()
      : { data: null };

    if (!adminRecord) {
      return null;
    }
  }

  const [
    ownerResponse,
    skillsResponse,
    mediaResponse,
    voteSummary,
    bookmarkResponse,
    projectRatings,
    coAuthorsMap,
    companyLinks,
    budget,
    ownerIsDemo,
  ] = await Promise.all([
      supabase
        .from("profiles")
        .select(
          "id, user_id, username, name, headline, avatar_url, city, country_id, countries ( name )",
        )
        .eq("user_id", typedProject.owner_id)
        .maybeSingle(),
      supabase
        .from("project_skills")
        .select(
          `
          skill_id,
          skills (
            name
          )
        `,
        )
        .eq("project_id", typedProject.id),
      supabase
        .from("project_media")
        .select(
          "id, project_id, owner_id, url, storage_path, file_name, mime_type, file_size, media_kind, sort_index, created_at",
        )
        .eq("project_id", typedProject.id)
        .order("sort_index", { ascending: true })
        .order("created_at", { ascending: true }),
      getProjectVoteSummary(supabase, typedProject.id, user?.id),
      user
        ? supabase
            .from("bookmarks")
            .select("id")
            .eq("user_id", user.id)
            .eq("target_project_id", typedProject.id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      // Composite rating shown on the homepage / search (votes + media + tech +
      // completeness + freshness), not the Wilson-only net votes. Shares the
      // leaderboard cache.
      getProjectRatings(),
      loadAcceptedCoAuthorsMap(supabase, "project", [typedProject.id]),
      loadProjectCompanyLinks(supabase, typedProject.id),
      getPublicProjectBudget(supabase, typedProject.id),
      isDemoUser(supabase, typedProject.owner_id),
    ]);

  const viewsCount =
    typeof (project as { views_count?: unknown }).views_count === "number"
      ? (project as { views_count: number }).views_count
      : 0;

  const owner = ownerResponse.data as
    | {
        id: string;
        user_id: string;
        username: string | null;
        name: string | null;
        headline: string | null;
        avatar_url: string | null;
        city: string | null;
        country_id: number | null;
        countries:
          | { name?: string | null }
          | Array<{ name?: string | null }>
          | null;
      }
    | null;
  // Country name is embedded via the profiles.country_id -> countries FK in the
  // owner select above, so no extra round-trip is needed here.
  const countryName = getRelationName(owner?.countries ?? null);

  return {
    project: typedProject,
    coAuthors: coAuthorsMap.get(typedProject.id) ?? [],
    owner: owner
      ? {
          id: owner.id,
          userId: owner.user_id,
          username: owner.username || null,
          name: owner.name || null,
          headline: owner.headline || null,
          avatarUrl: owner.avatar_url || null,
          city: owner.city || null,
          countryName,
        }
      : null,
    technologies: ((skillsResponse.data || []) as Array<{
      skill_id: number;
      skills: { name?: string | null } | Array<{ name?: string | null }> | null;
    }>)
      .map((relation) => {
        const name = getRelationName(relation.skills);

        if (!name) {
          return null;
        }

        return {
          id: relation.skill_id,
          name,
        };
      })
      .filter((item): item is { id: number; name: string } => Boolean(item)),
    media: ((mediaResponse.data || []) as ProjectMediaItem[]).map((item) =>
      normalizeProjectMediaItem(item),
    ),
    voteSummary,
    rating: ownerIsDemo ? null : projectRatings[typedProject.id] ?? null,
    viewsCount,
    ownerIsDemo,
    isAuthenticated: Boolean(user),
    isOwner,
    isBookmarked: Boolean(bookmarkResponse.data),
    companyLinks,
    budget,
  };
}

// One read per request: generateMetadata and the page both ask for it, and
// React's cache lives only for the request, so no viewer sees another's data.
export const getPublicProjectPageData = cache(loadPublicProjectPageData);

async function loadPublicProfilePageData(
  username: string,
  locale?: string | null,
  options?: { asGuest?: boolean },
): Promise<PublicProfilePageData | null> {
  // As a guest: no session cookie is read, so the page around it can be
  // cached and served to every visitor (the home hero shows one this way).
  const asGuest = options?.asGuest === true;
  const publicClient = asGuest ? createPublicReadOnlyClient() : null;
  if (!publicClient) noStore();
  const supabase = publicClient ?? (await createClient());
  const dataClient = createAdminClient() ?? supabase;

  // Two rounds of reads: the session and the profile first, then everything
  // about the profile at once (see loadPublicProjectPageData).
  const [
    {
      data: { user },
    },
    { data: profile },
  ] = await Promise.all([
    supabase.auth.getUser(),
    supabase
      .from("profiles")
      .select(
        "id, user_id, username, name, headline, bio, avatar_url, country_id, city, category_id, website, github, twitter, linkedin, behance, dribbble, artstation, vimeo, youtube, instagram, telegram_username, preferred_contact_method, experience_level, experience_years, open_to, work_formats, additional_info, profile_visibility, moderation_status, email_verified",
      )
      .eq("username", username)
      .maybeSingle(),
  ]);

  if (!profile) {
    return null;
  }

  const typedProfile = {
    ...(profile as PublicProfileRow),
    open_to: normalizeOpenTo((profile as { open_to?: unknown }).open_to),
  };
  const isOwner = user?.id === typedProfile.user_id;

  // A hidden profile is visible only to its owner and admins. Settled before
  // the rest is read: those reads use the service key.
  if (!isOwner && !isPublicModerationStatus(typedProfile.moderation_status)) {
    const { data: adminRecord } = user
      ? await supabase
          .from("platform_admins")
          .select("user_id")
          .eq("user_id", user.id)
          .maybeSingle()
      : { data: null };

    if (!adminRecord) {
      return null;
    }
  }

  const [
    skillsResponse,
    languagesResponse,
    educationResponse,
    certificatesResponse,
    qasResponse,
    workExperienceResponse,
    projectsResponse,
    articlesResponse,
    voteSummary,
    countryResponse,
    categoryResponse,
    bookmarkResponse,
    followResponse,
    badges,
    badgeProgress,
    viewerSettingsResponse,
    privateDetailsResponse,
    projectRatings,
    creatorRatings,
    isDemo,
  ] = await Promise.all([
    dataClient
      .from("profile_skills")
      .select(
        `
        skill_id,
        skills (
          name
        )
      `,
      )
      .eq("profile_id", typedProfile.id),
    dataClient
      .from("profile_languages")
      .select(
        `
        id,
        proficiency_level,
        languages (
          name
        )
      `,
      )
      .eq("profile_id", typedProfile.id),
    dataClient
      .from("profile_education")
      .select(
        "id, institution, degree, field_of_study, started_on, completed_on, description",
      )
      .eq("profile_id", typedProfile.id)
      .order("started_on", { ascending: false }),
    dataClient
      .from("profile_certificates")
      .select("id, title, issuer, issued_on, credential_url, file_url, file_name")
      .eq("profile_id", typedProfile.id)
      .order("issued_on", { ascending: false }),
    dataClient
      .from("profile_qas")
      .select("id, question, answer")
      .eq("profile_id", typedProfile.id),
    dataClient
      .from("profile_work_experience")
      .select(
        "id, company_name, position, started_year, ended_year, is_current, responsibilities",
      )
      .eq("profile_id", typedProfile.id)
      .order("started_year", { ascending: false }),
    supabase
      .from("projects")
      .select(
        "id, title, slug, description, score, cover_url, is_pinned, moderation_status, status, kind",
      )
      .eq("owner_id", typedProfile.user_id)
      .eq("status", "published")
      .order("is_pinned", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("articles")
      .select(
        `id, slug, title, excerpt, cover_image_url, content_locale, published_at, created_at, ${ARTICLE_CARD_TRANSLATION_COLUMNS}`,
      )
      .eq("author_user_id", typedProfile.user_id)
      .eq("status", "published")
      .eq("moderation_status", "approved")
      .order("published_at", { ascending: false }),
    getProfileVoteSummary(supabase, typedProfile.id, user?.id),
    typedProfile.country_id
      ? dataClient
          .from("countries")
          .select("name")
          .eq("id", typedProfile.country_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    typedProfile.category_id
      ? dataClient
          .from("profile_categories")
          .select("name")
          .eq("id", typedProfile.category_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    user
      ? supabase
          .from("bookmarks")
          .select("id")
          .eq("user_id", user.id)
          .eq("target_profile_id", typedProfile.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    user
      ? supabase
          .from("follows")
          .select("id")
          .eq("follower_user_id", user.id)
          .eq("following_user_id", typedProfile.user_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    listBadgesWithProgress(dataClient, typedProfile.user_id),
    // How far the owner is from the next level; the database answers only for
    // the signed-in caller, so it goes through the session client.
    isOwner
      ? getOwnBadgeProgress(supabase)
      : Promise.resolve<Partial<Record<BadgeKey, number>>>({}),
    // The viewer's own preference for whether other people's profiles render
    // with their custom theming. Only needed when browsing someone else.
    user && !isOwner
      ? supabase
          .from("profiles")
          .select("profile_visibility")
          .eq("user_id", user.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    // Owner-only table: read with the service key so the page knows whether an
    // email / phone exists and whether salary or the hourly rate is on show.
    // Only the owner's own values reach the page (summarizePrivateDetails).
    // Without the key, the owner still reads their own row through RLS;
    // visitors get nothing.
    dataClient
      .from("profile_private_details")
      .select(PROFILE_PRIVATE_DETAILS_COLUMNS)
      .eq("user_id", typedProfile.user_id)
      .maybeSingle(),
    // The persisted projects.score column is Wilson-only (votes), so it reads 0
    // for projects with no votes even when the composite rating shown on the
    // homepage / search is higher. Override with the same composite rating
    // below. The creator rating map (same leaderboard cache) backs the profile
    // rating badge, which would otherwise show only net votes.
    getProjectRatings(),
    getCreatorRatings(),
    isDemoUser(dataClient, typedProfile.user_id),
  ]);

  const profileSettings = normalizeProfileSettings(typedProfile.profile_visibility);
  const showOthersCustomization = isOwner
    ? true
    : normalizeProfileSettings(
        (viewerSettingsResponse.data as { profile_visibility?: unknown } | null)
          ?.profile_visibility,
      ).viewerPreferences.showOthersCustomization;
  const effectivePresentation = applyViewerCustomizationPreference(
    profileSettings.presentation,
    showOthersCustomization,
  );

  const skillsCount = (skillsResponse.data || []).length;
  const languagesCount = (languagesResponse.data || []).length;
  const educationCount = (educationResponse.data || []).length;
  const certificatesCount = (certificatesResponse.data || []).length;
  const qaCount = (qasResponse.data || []).length;
  const workExperienceCount = (workExperienceResponse.data || []).length;
  const privateDetails = summarizePrivateDetails(
    privateDetailsResponse.data as ProfilePrivateDetailsRow | null,
    { isOwner },
  );

  const completeness = getProfileCompletenessBreakdown({
    username: typedProfile.username,
    name: typedProfile.name,
    avatarUrl: typedProfile.avatar_url,
    headline: typedProfile.headline,
    bio: typedProfile.bio,
    countryId: typedProfile.country_id,
    city: typedProfile.city,
    website: typedProfile.website,
    github: typedProfile.github,
    twitter: typedProfile.twitter,
    linkedin: typedProfile.linkedin,
    behance: typedProfile.behance,
    dribbble: typedProfile.dribbble,
    artstation: typedProfile.artstation,
    vimeo: typedProfile.vimeo,
    youtube: typedProfile.youtube,
    instagram: typedProfile.instagram,
    hasPrivateContact: privateDetails.contact.hasEmail || privateDetails.contact.hasPhone,
    telegramUsername: typedProfile.telegram_username,
    preferredContactMethod: typedProfile.preferred_contact_method,
    experienceLevel: typedProfile.experience_level,
    experienceYears: typedProfile.experience_years,
    openToCount: typedProfile.open_to.length,
    additionalInfo: typedProfile.additional_info,
    skillsCount,
    languagesCount,
    educationCount,
    certificateCount: certificatesCount,
    qaCount,
    workExperienceCount,
  });

  return {
    profile: {
      ...typedProfile,
      visibility: {
        about: profileSettings.about,
        professionalDetails: profileSettings.professionalDetails,
        workExperience: profileSettings.workExperience,
        skills: profileSettings.skills,
        languages: profileSettings.languages,
        education: profileSettings.education,
        certificates: profileSettings.certificates,
        qa: profileSettings.qa,
        links: profileSettings.links,
      },
      presentation: effectivePresentation,
      countryName: countryResponse.data?.name || null,
      categoryName: categoryResponse.data?.name || null,
    },
    technologies: ((skillsResponse.data || []) as Array<{
      skill_id: number;
      skills: { name?: string | null } | Array<{ name?: string | null }> | null;
    }>)
      .map((relation) => {
        const name = getRelationName(relation.skills);

        if (!name) {
          return null;
        }

        return {
          id: relation.skill_id,
          name,
        };
      })
      .filter((item): item is { id: number; name: string } => Boolean(item)),
    languages: ((languagesResponse.data || []) as Array<{
      id: string;
      proficiency_level: string | null;
      languages: { name?: string | null } | Array<{ name?: string | null }> | null;
    }>)
      .map((item) => {
        const name = getRelationName(item.languages);

        if (!name) {
          return null;
        }

        return {
          id: item.id,
          name,
          level: item.proficiency_level,
        };
      })
      .filter((item): item is { id: string; name: string; level: string | null } =>
        Boolean(item),
      ),
    education: (educationResponse.data || []) as PublicProfilePageData["education"],
    certificates:
      (certificatesResponse.data || []) as PublicProfilePageData["certificates"],
    qas: (qasResponse.data || []) as PublicProfilePageData["qas"],
    workExperience:
      (workExperienceResponse.data || []) as PublicProfilePageData["workExperience"],
    projects: ((projectsResponse.data || []) as Array<{
      id: string;
      title: string;
      slug: string | null;
      description: string | null;
      score: number | null;
      cover_url: string | null;
      is_pinned: boolean | null;
      moderation_status: string | null;
    }>)
      .filter((project) => isPublicModerationStatus(project.moderation_status))
      .map((project) => ({
        ...project,
        // A demo profile's work is a sample: it carries no rating.
        score: isDemo ? null : projectRatings[project.id] ?? project.score,
      })),
    articles: (
      (articlesResponse.data || []) as unknown as Array<
        PublicProfilePageData["articles"][number] &
          ArticleCardTranslationRow & { content_locale: string | null }
      >
    ).map((article) => {
      // Localize title/excerpt to the viewing locale and resolve the cover
      // (a cover uploaded on only one language tab lives in `translations`).
      const localized = localizeArticleListFields(
        { ...article, translations: toArticleCardTranslations(article) },
        locale,
      );
      return {
        id: article.id,
        slug: article.slug,
        title: localized.title,
        excerpt: localized.excerpt,
        cover_image_url: localized.cover_image_url,
        published_at: article.published_at,
        created_at: article.created_at,
      };
    }),
    // The owner gets the whole catalog with progress; visitors only what was
    // earned and is meant for the public profile.
    badges: isOwner
      ? badges.map((entry) => ({
          ...entry,
          progress: badgeProgress[entry.badge.key] ?? null,
        }))
      : badges.filter((entry) => entry.earned && entry.badge.publicOnProfile),
    completeness,
    contact: privateDetails.contact,
    salary: privateDetails.salary,
    hourlyRate: privateDetails.hourlyRate,
    voteSummary,
    profileRating: isDemo ? null : creatorRatings[typedProfile.id] ?? null,
    isDemo,
    isAuthenticated: Boolean(user),
    isOwner,
    isBookmarked: Boolean(bookmarkResponse.data),
    isFollowing: Boolean(followResponse.data),
  };
}

/** One read per request, shared by generateMetadata and the page. */
export const getPublicProfilePageData = cache(
  (username: string, locale?: string | null) =>
    loadPublicProfilePageData(username, locale),
);

/** The profile as any guest sees it, without reading the session cookie. */
export const getGuestProfilePageData = cache(
  (username: string, locale?: string | null) =>
    loadPublicProfilePageData(username, locale, { asGuest: true }),
);

export type UserProjectsPageResult = {
  profile: {
    name: string | null;
    username: string | null;
  };
  projects: Array<{
    id: string;
    title: string;
    slug: string | null;
    description: string | null;
    score: number | null;
    cover_url: string | null;
    is_pinned: boolean | null;
  }>;
  totalCount: number;
  currentPage: number;
  totalPages: number;
};

export type UserArticlesPageResult = {
  profile: {
    name: string | null;
    username: string | null;
  };
  articles: Array<{
    id: string;
    slug: string;
    title: string;
    excerpt: string | null;
    content: string | null;
    cover_image_url: string | null;
    hero_video_url: string | null;
    views_count: number;
    likes_count: number;
    comments_count: number;
    published_at: string | null;
    created_at: string | null;
    pinned_until: string | null;
    category: {
      id: number;
      slug: string;
      name: string;
      nameUk: string | null;
      description: string | null;
      adminOnly: boolean;
    } | null;
    author: {
      userId: string;
      username: string | null;
      name: string | null;
      avatarUrl: string | null;
    } | null;
    coAuthors: ContentAuthor[];
  }>;
  totalCount: number;
  currentPage: number;
  totalPages: number;
};

export async function getUserArticlesPage(
  username: string,
  options: { page: number; perPage: number; locale?: string | null },
): Promise<UserArticlesPageResult | null> {
  noStore();
  const supabase = await createClient();

  const { data: profile } = await supabase
    .from("profiles")
    .select("user_id, username, name, avatar_url, moderation_status")
    .eq("username", username)
    .maybeSingle();

  if (!profile) {
    return null;
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const isOwner = user?.id === profile.user_id;

  if (!isOwner && !isPublicModerationStatus(profile.moderation_status)) {
    return null;
  }

  // Own articles AND co-authored ones (accepted invites).
  const coAuthoredIds = await loadCoAuthoredContentIds(
    supabase,
    "article",
    profile.user_id,
  );
  const authorOrFilter =
    coAuthoredIds.length > 0
      ? `author_user_id.eq.${profile.user_id},id.in.(${coAuthoredIds.join(",")})`
      : null;

  // Topics are not part of an author's article body of work — they live on
  // /discussions. The count must apply the same filter as the page query, or
  // pagination promises rows that are then filtered away.
  const discussionCategoryIds = await getDiscussionsCategoryIds(supabase);

  let countQuery = supabase
    .from("articles")
    .select("id", { count: "exact", head: true })
    .eq("status", "published")
    .eq("moderation_status", "approved");
  countQuery = authorOrFilter
    ? countQuery.or(authorOrFilter)
    : countQuery.eq("author_user_id", profile.user_id);
  countQuery = excludeSectionCategories(countQuery, discussionCategoryIds);
  const { count } = await countQuery;

  const totalCount = count || 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / options.perPage));
  const currentPage = Math.max(1, Math.min(options.page, totalPages));
  const from = (currentPage - 1) * options.perPage;
  const to = from + options.perPage - 1;

  let articlesQuery = supabase
    .from("articles")
    .select(
      "id, author_user_id, slug, title, excerpt, content, cover_image_url, translations, content_locale, hero_video_url, views_count, likes_count, comments_count, published_at, created_at, pinned_until, category_id",
    )
    .eq("status", "published")
    .eq("moderation_status", "approved");
  articlesQuery = authorOrFilter
    ? articlesQuery.or(authorOrFilter)
    : articlesQuery.eq("author_user_id", profile.user_id);
  // Both `.or()` calls are AND-ed by PostgREST.
  articlesQuery = excludeSectionCategories(
    articlesQuery,
    discussionCategoryIds,
  );
  const { data: articles } = await articlesQuery
    .order("published_at", { ascending: false })
    .range(from, to);

  const rows = (articles || []) as Array<{
    id: string;
    author_user_id: string | null;
    slug: string;
    title: string;
    excerpt: string | null;
    content: string | null;
    cover_image_url: string | null;
    translations:
      | Record<
          string,
          {
            title?: string;
            excerpt?: string | null;
            content?: string;
            cover_image_url?: string | null;
          } | null
        >
      | null;
    content_locale: string | null;
    hero_video_url: string | null;
    views_count: number | null;
    likes_count: number | null;
    comments_count: number | null;
    published_at: string | null;
    created_at: string | null;
    pinned_until: string | null;
    category_id: number | null;
  }>;
  const categoryIds = Array.from(
    new Set(
      rows
        .map((item) => item.category_id)
        .filter((item): item is number => typeof item === "number"),
    ),
  );

  // Like/comment counts are read straight from the denormalized
  // articles.likes_count / comments_count columns (maintained by triggers),
  // so only category metadata needs a follow-up lookup.
  const categoriesResponse =
    categoryIds.length > 0
      ? await supabase
          .from("article_categories")
          .select("id, slug, name, name_uk, description, admin_only")
          .in("id", categoryIds)
      : { data: [] };

  const categoryRows = (categoriesResponse.data || []) as Array<{
    id: number;
    slug: string;
    name: string;
    name_uk: string | null;
    description: string | null;
    admin_only: boolean | null;
  }>;

  const categoryMap = new Map(
    categoryRows.map((item) => [
      item.id,
      {
        id: item.id,
        slug: item.slug,
        name: item.name,
        nameUk: item.name_uk,
        description: item.description,
        adminOnly: Boolean(item.admin_only),
      },
    ]),
  );

  // Resolve the real primary author per row (a co-authored article's creator
  // is someone other than this profile) plus the accepted co-authors.
  const authorIds = Array.from(
    new Set(rows.map((item) => item.author_user_id).filter(Boolean)),
  ) as string[];
  const { data: authorProfiles } =
    authorIds.length > 0
      ? await supabase
          .from("profiles")
          .select("user_id, username, name, avatar_url")
          .in("user_id", authorIds)
      : { data: [] };
  const authorMap = new Map(
    ((authorProfiles || []) as Array<{
      user_id: string;
      username: string | null;
      name: string | null;
      avatar_url: string | null;
    }>).map((row) => [
      row.user_id,
      {
        userId: row.user_id,
        username: row.username,
        name: row.name,
        avatarUrl: row.avatar_url,
      },
    ]),
  );
  const coAuthorsMap = await loadAcceptedCoAuthorsMap(
    supabase,
    "article",
    rows.map((item) => item.id),
  );

  return {
    profile: {
      name: profile.name,
      username: profile.username,
    },
    articles: rows.map((item) => {
      const localized = localizeArticleListFields(item, options.locale);
      return {
      id: item.id,
      slug: item.slug,
      title: localized.title,
      excerpt: localized.excerpt,
      content: item.content,
      cover_image_url: localized.cover_image_url,
      hero_video_url: item.hero_video_url,
      views_count: item.views_count || 0,
      likes_count: item.likes_count || 0,
      comments_count: item.comments_count || 0,
      published_at: item.published_at,
      created_at: item.created_at,
      pinned_until: item.pinned_until,
      category: item.category_id ? categoryMap.get(item.category_id) || null : null,
      author: item.author_user_id
        ? authorMap.get(item.author_user_id) || null
        : null,
      coAuthors: coAuthorsMap.get(item.id) ?? [],
      };
    }),
    totalCount,
    currentPage,
    totalPages,
  };
}

export type UserPollsPageResult = {
  profile: { name: string | null; username: string | null };
  polls: PollFeedItem[];
  totalCount: number;
  currentPage: number;
  totalPages: number;
};

export async function getUserPollsPage(
  username: string,
  options: { page: number; perPage: number },
): Promise<UserPollsPageResult | null> {
  noStore();
  const supabase = await createClient();

  const { data: profile } = await supabase
    .from("profiles")
    .select("user_id, username, name, avatar_url, moderation_status")
    .eq("username", username)
    .maybeSingle();

  if (!profile) {
    return null;
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const isOwner = user?.id === profile.user_id;

  if (!isOwner && !isPublicModerationStatus(profile.moderation_status)) {
    return null;
  }

  // Own polls AND co-authored ones (accepted invites).
  const coAuthoredIds = await loadCoAuthoredContentIds(
    supabase,
    "poll",
    profile.user_id,
  );
  const authorOrFilter =
    coAuthoredIds.length > 0
      ? `author_user_id.eq.${profile.user_id},id.in.(${coAuthoredIds.join(",")})`
      : null;

  let countQuery = supabase
    .from("polls")
    .select("id", { count: "exact", head: true })
    .eq("status", "published")
    .eq("moderation_status", "approved");
  countQuery = authorOrFilter
    ? countQuery.or(authorOrFilter)
    : countQuery.eq("author_user_id", profile.user_id);
  const { count } = await countQuery;

  const totalCount = count || 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / options.perPage));
  const currentPage = Math.max(1, Math.min(options.page, totalPages));
  const from = (currentPage - 1) * options.perPage;
  const to = from + options.perPage - 1;

  let pollsQuery = supabase
    .from("polls")
    .select(
      "id, author_user_id, slug, title, excerpt, cover_image_url, views_count, likes_count, comments_count, responses_count, published_at, created_at, closes_at, pinned_until, category_id",
    )
    .eq("status", "published")
    .eq("moderation_status", "approved");
  pollsQuery = authorOrFilter
    ? pollsQuery.or(authorOrFilter)
    : pollsQuery.eq("author_user_id", profile.user_id);
  const { data: pollRows } = await pollsQuery
    .order("published_at", { ascending: false })
    .range(from, to);

  const rows = (pollRows || []) as Array<{
    id: string;
    author_user_id: string | null;
    slug: string;
    title: string;
    excerpt: string | null;
    cover_image_url: string | null;
    views_count: number | null;
    likes_count: number | null;
    comments_count: number | null;
    responses_count: number | null;
    published_at: string | null;
    created_at: string | null;
    closes_at: string | null;
    pinned_until: string | null;
    category_id: number | null;
  }>;

  const categoryIds = Array.from(
    new Set(
      rows
        .map((item) => item.category_id)
        .filter((item): item is number => typeof item === "number"),
    ),
  );
  const pollIds = rows.map((item) => item.id);

  const [categoriesResponse, questionRowsResponse] = await Promise.all([
    categoryIds.length > 0
      ? supabase
          .from("poll_categories")
          .select("id, slug, name, name_uk, description, admin_only")
          .in("id", categoryIds)
      : Promise.resolve({ data: [] }),
    pollIds.length > 0
      ? supabase.from("poll_questions").select("poll_id").in("poll_id", pollIds)
      : Promise.resolve({ data: [] }),
  ]);

  const categoryRows = (categoriesResponse.data || []) as Array<{
    id: number;
    slug: string;
    name: string;
    name_uk: string | null;
    description: string | null;
    admin_only: boolean | null;
  }>;
  const categoryMap = new Map(
    categoryRows.map((item) => [
      item.id,
      {
        id: item.id,
        slug: item.slug,
        name: item.name,
        nameUk: item.name_uk,
        description: item.description,
        adminOnly: Boolean(item.admin_only),
      },
    ]),
  );

  const questionCountByPoll = new Map<string, number>();
  for (const row of (questionRowsResponse.data || []) as Array<{ poll_id: string }>) {
    questionCountByPoll.set(row.poll_id, (questionCountByPoll.get(row.poll_id) ?? 0) + 1);
  }

  // Resolve the real primary author per row plus accepted co-authors, so a
  // co-authored poll shows its true creator on every author's profile.
  const authorIds = Array.from(
    new Set(rows.map((item) => item.author_user_id).filter(Boolean)),
  ) as string[];
  const { data: authorProfiles } =
    authorIds.length > 0
      ? await supabase
          .from("profiles")
          .select("user_id, username, name, avatar_url")
          .in("user_id", authorIds)
      : { data: [] };
  const authorMap = new Map(
    ((authorProfiles || []) as Array<{
      user_id: string;
      username: string | null;
      name: string | null;
      avatar_url: string | null;
    }>).map((row) => [
      row.user_id,
      {
        userId: row.user_id,
        username: row.username,
        name: row.name,
        avatarUrl: row.avatar_url,
      },
    ]),
  );
  const coAuthorsMap = await loadAcceptedCoAuthorsMap(
    supabase,
    "poll",
    rows.map((item) => item.id),
  );

  return {
    profile: { name: profile.name, username: profile.username },
    polls: rows.map(
      (item): PollFeedItem => ({
        id: item.id,
        slug: item.slug,
        title: item.title,
        excerpt: item.excerpt,
        content: null,
        coverImageUrl: item.cover_image_url,
        publishedAt: item.published_at,
        createdAt: item.created_at,
        closesAt: item.closes_at,
        viewsCount: item.views_count || 0,
        likesCount: item.likes_count || 0,
        commentsCount: item.comments_count || 0,
        responsesCount: item.responses_count || 0,
        questionCount: questionCountByPoll.get(item.id) ?? 0,
        category: item.category_id ? categoryMap.get(item.category_id) || null : null,
        author: item.author_user_id
          ? authorMap.get(item.author_user_id) || null
          : null,
        coAuthors: coAuthorsMap.get(item.id) ?? [],
        authorDeleted: false,
        pinnedUntil: item.pinned_until,
      }),
    ),
    totalCount,
    currentPage,
    totalPages,
  };
}

export async function getUserProjectsPage(
  username: string,
  options: { page: number; perPage: number },
): Promise<UserProjectsPageResult | null> {
  noStore();
  const supabase = await createClient();

  const { data: profile } = await supabase
    .from("profiles")
    .select("user_id, username, name, moderation_status")
    .eq("username", username)
    .maybeSingle();

  if (!profile) {
    return null;
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const isOwner = user?.id === profile.user_id;

  if (!isOwner && !isPublicModerationStatus(profile.moderation_status)) {
    return null;
  }

  // A profile lists the user's own projects AND the ones they co-author
  // (accepted invites), so collaborative work surfaces on every author's page.
  const coAuthoredIds = await loadCoAuthoredContentIds(
    supabase,
    "project",
    profile.user_id,
  );
  const authorOrFilter =
    coAuthoredIds.length > 0
      ? `owner_id.eq.${profile.user_id},id.in.(${coAuthoredIds.join(",")})`
      : null;

  let countQuery = supabase
    .from("projects")
    .select("id", { count: "exact", head: true })
    .eq("moderation_status", "approved")
    .eq("status", "published");
  countQuery = authorOrFilter
    ? countQuery.or(authorOrFilter)
    : countQuery.eq("owner_id", profile.user_id);
  const { count } = await countQuery;

  const totalCount = count || 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / options.perPage));
  const currentPage = Math.max(1, Math.min(options.page, totalPages));
  const from = (currentPage - 1) * options.perPage;
  const to = from + options.perPage - 1;

  let projectsQuery = supabase
    .from("projects")
    .select("id, title, slug, description, score, cover_url, is_pinned, kind")
    .eq("moderation_status", "approved")
    .eq("status", "published");
  projectsQuery = authorOrFilter
    ? projectsQuery.or(authorOrFilter)
    : projectsQuery.eq("owner_id", profile.user_id);
  const { data: projects } = await projectsQuery
    .order("is_pinned", { ascending: false })
    .order("created_at", { ascending: false })
    .range(from, to);

  // Override the Wilson-only persisted score with the composite rating shown on
  // the homepage / search (see getPublicProfilePageData for the rationale).
  const projectRatings = await getProjectRatings();

  return {
    profile: {
      name: profile.name,
      username: profile.username,
    },
    projects: ((projects || []) as UserProjectsPageResult["projects"]).map(
      (project) => ({
        ...project,
        score: projectRatings[project.id] ?? project.score,
      }),
    ),
    totalCount,
    currentPage,
    totalPages,
  };
}

export type RelatedProjectItem = {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  score: number | null;
  cover_url: string | null;
  kind: string | null;
  ownerName: string | null;
  ownerUsername: string | null;
  coAuthorNames: string[];
};

type RelatedProjectRow = {
  id: string;
  owner_id: string;
  title: string;
  slug: string | null;
  description: string | null;
  score: number | null;
  cover_url: string | null;
  kind: string | null;
  created_at: string | null;
  moderation_status: string | null;
};

/**
 * Hard cap on candidate skill-link rows pulled in. The previous
 * `.limit(1000)` had no ordering, so a project tagged with anything popular
 * got an arbitrary 1000-row slice of Postgres' physical order — the related
 * list was partly random. This budget is paged properly and spent
 * rarest-technology-first, so if it runs out it runs out on the tag that
 * discriminates least.
 */
const RELATED_LINK_BUDGET = 6000;
const LINK_PAGE_SIZE = 1000;
const ID_CHUNK_SIZE = 200;

/**
 * Public-project count per skill, from the `skill_directory_stats` view.
 * Doubles as the document frequency behind the IDF weighting and as the
 * rarity order for spending the candidate budget. Returns an empty map if the
 * view is unavailable, in which case every skill is treated as equally rare —
 * degrading to the old uniform weighting rather than failing the section.
 */
async function loadSkillProjectCounts(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<Map<number, number>> {
  const { data, error } = await supabase
    .from("skill_directory_stats")
    .select("id, project_count");

  if (error || !data) {
    return new Map();
  }

  return new Map(
    (data as Array<{ id: number; project_count: number | null }>).map((row) => [
      row.id,
      row.project_count ?? 0,
    ]),
  );
}

/**
 * Ids of projects sharing at least one of the reference technologies.
 *
 * Walks the technologies rarest-first and pages each one properly, stopping at
 * `RELATED_LINK_BUDGET`. Unlike the old single unordered `.limit(1000)`, a
 * truncation here costs the least informative tag rather than an arbitrary
 * slice of all of them.
 */
async function loadCandidateIdsBySkill(
  supabase: Awaited<ReturnType<typeof createClient>>,
  skillIdsByRarity: number[],
  excludeProjectId: string,
): Promise<string[]> {
  const ids = new Set<string>();
  let budget = RELATED_LINK_BUDGET;

  for (const skillId of skillIdsByRarity) {
    if (budget <= 0) {
      break;
    }

    let from = 0;

    while (budget > 0) {
      const pageSize = Math.min(LINK_PAGE_SIZE, budget);
      const { data, error } = await supabase
        .from("project_skills")
        .select("project_id")
        .eq("skill_id", skillId)
        .range(from, from + pageSize - 1);

      if (error) {
        break;
      }

      const rows = (data || []) as Array<{ project_id: string }>;

      for (const row of rows) {
        if (row.project_id !== excludeProjectId) {
          ids.add(row.project_id);
        }
      }

      budget -= rows.length;

      if (rows.length < pageSize) {
        break;
      }

      from += pageSize;
    }
  }

  return [...ids];
}

/**
 * Padding candidates: the strongest recent public projects, same format first.
 * Only ever used behind genuine matches (see `selectRelated`'s tiers), so a
 * project with no technologies still gets a useful section instead of none.
 */
async function loadFallbackCandidateIds(
  supabase: Awaited<ReturnType<typeof createClient>>,
  kind: string | null,
  excludeProjectId: string,
  limit: number,
): Promise<string[]> {
  const run = async (matchKind: string | null) => {
    let query = supabase
      .from("projects")
      .select("id")
      .eq("status", "published")
      .not("slug", "is", null)
      .neq("id", excludeProjectId)
      .order("score", { ascending: false, nullsFirst: false })
      .limit(limit);

    if (matchKind) {
      query = query.eq("kind", matchKind);
    }

    const { data, error } = await query;
    return error ? [] : ((data || []) as Array<{ id: string }>).map((row) => row.id);
  };

  const sameKind = kind ? await run(kind) : [];

  return sameKind.length >= limit ? sameKind : [...sameKind, ...(await run(null))];
}

/**
 * `in(ids)` lookup chunked so a long id list cannot blow the request-URL
 * length limit and silently drop rows.
 */
async function fetchInChunks<T>(
  ids: Array<string | number>,
  build: (
    chunk: Array<string | number>,
  ) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<T[]> {
  const out: T[] = [];

  for (let index = 0; index < ids.length; index += ID_CHUNK_SIZE) {
    const { data, error } = await build(ids.slice(index, index + ID_CHUNK_SIZE));

    if (error) {
      continue;
    }

    out.push(...((data || []) as T[]));
  }

  return out;
}

/**
 * Recommended projects for the one being viewed.
 *
 * Ranks IDF-weighted stack similarity first (a shared rare technology means
 * far more than a shared ubiquitous one), then format, quality and freshness,
 * caps how many slots one creator may take, and — for signed-in visitors —
 * blends in a bounded personal term from what they engage with. Falls through
 * to same-format and then strong-recent work so the section is not empty for a
 * project with no or only-unique technologies.
 *
 * See `src/lib/recommendations.ts` for the scoring itself.
 */
type RelatedProjectsReference = {
  projectId: string;
  skillIds: number[];
  kind?: string | null;
  ownerUserId?: string | null;
};

/** A project's suggestions change only as other work is published. */
const RELATED_REVALIDATE_SECONDS = 600;

export async function getRelatedProjects(
  reference: RelatedProjectsReference,
  limit = RELATED_ITEMS_LIMIT,
  viewer: ViewerAffinity | null = null,
): Promise<RelatedProjectItem[]> {
  noStore();

  if (limit <= 0) {
    return [];
  }

  // Without a personal term the result depends on the project alone, so every
  // such visitor shares one computation for a while.
  if (!viewer) {
    try {
      return await getImpersonalRelatedProjects(reference, limit);
    } catch {
      // Fall through to an uncached read.
    }
  }

  return computeRelatedProjects(await createClient(), reference, limit, viewer);
}

const getImpersonalRelatedProjects = unstable_cache(
  async (reference: RelatedProjectsReference, limit: number) => {
    const supabase = createPublicReadOnlyClient();
    if (!supabase) {
      throw new Error("The public Supabase client is not configured");
    }
    return computeRelatedProjects(supabase, reference, limit, null);
  },
  ["related-projects-v1"],
  { revalidate: RELATED_REVALIDATE_SECONDS, tags: ["related"] },
);

async function computeRelatedProjects(
  supabase: Awaited<ReturnType<typeof createClient>>,
  reference: RelatedProjectsReference,
  limit: number,
  viewer: ViewerAffinity | null,
): Promise<RelatedProjectItem[]> {
  const { projectId, skillIds: referenceSkillIds } = reference;

  // 1. Per-skill project counts drive both the IDF weighting and the order in
  //    which we spend the candidate budget. The padding candidates (3) do not
  //    depend on them, so they load at the same time.
  const [skillCounts, fallbackIds] = await Promise.all([
    loadSkillProjectCounts(supabase),
    // 3. A project with no (or only unique) technologies still deserves a
    //    section, so top up the candidate pool with strong recent work of the
    //    same format. `selectRelated` keeps these behind genuine matches.
    loadFallbackCandidateIds(
      supabase,
      reference.kind ?? null,
      projectId,
      Math.max(limit * 4, 24),
    ),
  ]);
  const totalProjects = [...skillCounts.values()].reduce(
    (max, count) => (count > max ? count : max),
    0,
  );
  const idf = buildSkillIdf(skillCounts, Math.max(totalProjects, 1));

  // 2. Candidates sharing a technology, rarest technology first.
  const candidateIds = await loadCandidateIdsBySkill(
    supabase,
    orderSkillsByRarity(referenceSkillIds, skillCounts),
    projectId,
  );

  const allCandidateIds = [...new Set([...candidateIds, ...fallbackIds])];

  if (allCandidateIds.length === 0) {
    return [];
  }

  // 4. Keep only public, published candidates with a slug to link to.
  const rows = await fetchInChunks<RelatedProjectRow>(allCandidateIds, (chunk) =>
    supabase
      .from("projects")
      .select(
        "id, owner_id, title, slug, description, score, cover_url, kind, created_at, moderation_status",
      )
      .in("id", chunk)
      .eq("status", "published")
      .not("slug", "is", null),
  );

  const projects = rows.filter((row) => isPublicModerationStatus(row.moderation_status));

  if (projects.length === 0) {
    return [];
  }

  // 5. Hydrate each candidate's full stack and media count — similarity needs
  //    the whole tag set, not only the tags shared with the reference.
  const projectIds = projects.map((row) => row.id);
  const [candidateSkills, mediaRows, owners, projectRatings] = await Promise.all([
    fetchInChunks<{ project_id: string; skill_id: number }>(projectIds, (chunk) =>
      supabase.from("project_skills").select("project_id, skill_id").in("project_id", chunk),
    ),
    fetchInChunks<{ project_id: string }>(projectIds, (chunk) =>
      supabase.from("project_media").select("project_id").in("project_id", chunk),
    ),
    fetchInChunks<{ user_id: string; name: string | null; username: string | null }>(
      Array.from(new Set(projects.map((row) => row.owner_id))),
      (chunk) =>
        supabase.from("profiles").select("user_id, name, username").in("user_id", chunk),
    ),
    // Override the Wilson-only persisted score with the composite rating shown
    // on the homepage / search (see getPublicProfilePageData for the rationale).
    getProjectRatings(),
  ]);

  const skillsByProject = new Map<string, number[]>();
  for (const row of candidateSkills) {
    const list = skillsByProject.get(row.project_id) ?? [];
    list.push(row.skill_id);
    skillsByProject.set(row.project_id, list);
  }

  const mediaCountByProject = new Map<string, number>();
  for (const row of mediaRows) {
    mediaCountByProject.set(
      row.project_id,
      (mediaCountByProject.get(row.project_id) ?? 0) + 1,
    );
  }

  const ownerByUserId = new Map(owners.map((owner) => [owner.user_id, owner]));
  const ratingFor = (row: RelatedProjectRow) => projectRatings[row.id] ?? row.score;

  // 6. Score, diversify and select.
  const ranked = selectRelated(
    projects.map((row) => ({
      item: row,
      candidate: {
        id: row.id,
        ownerUserId: row.owner_id,
        kind: row.kind,
        skillIds: skillsByProject.get(row.id) ?? [],
        score: ratingFor(row) ?? 0,
        createdAt: row.created_at,
        hasCover: Boolean(row.cover_url),
        mediaCount: mediaCountByProject.get(row.id) ?? 0,
      },
    })),
    {
      id: projectId,
      ownerUserId: reference.ownerUserId ?? "",
      kind: reference.kind ?? null,
      skillIds: referenceSkillIds,
    },
    { idf, nowMs: Date.now(), affinity: viewer },
    limit,
  );

  const items = ranked.map(({ item: row }) => {
    const owner = ownerByUserId.get(row.owner_id);
    return {
      id: row.id,
      title: row.title,
      slug: row.slug as string,
      description: row.description,
      score: ratingFor(row),
      cover_url: row.cover_url,
      kind: row.kind,
      ownerName: owner?.name ?? null,
      ownerUsername: owner?.username ?? null,
      coAuthorNames: [] as string[],
    };
  });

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

export type RelatedCreatorItem = {
  username: string;
  name: string | null;
  headline: string | null;
  avatar_url: string | null;
  categoryName: string | null;
  countryName: string | null;
  city: string | null;
  technologies: Array<{ id: number; name: string }>;
  openTo: OpenToOption[];
};

type RelatedCreatorRow = {
  id: string;
  user_id: string;
  username: string | null;
  name: string | null;
  headline: string | null;
  avatar_url: string | null;
  city: string | null;
  country_id: number | null;
  category_id: number | null;
  created_at: string | null;
  moderation_status: string | null;
  open_to: string[] | null;
};

/**
 * Public creators related to the given profile, ranked by shared technologies
 * and (as a fallback / tiebreaker) the same profile category. Powers the
 * "Related creators" section on the public profile page — profile-to-profile
 * internal links that help visitors discover similar talent. Returns `[]` when
 * nothing public is related, so the caller can skip the section.
 */
export async function getRelatedCreators(
  profileId: string,
  referenceSkillIds: number[],
  categoryId: number | null,
  limit = RELATED_ITEMS_LIMIT,
): Promise<RelatedCreatorItem[]> {
  noStore();

  if (limit <= 0) {
    return [];
  }

  // Not personalised, so every visitor of the profile shares one computation
  // for a while.
  try {
    return await getCachedRelatedCreators(profileId, referenceSkillIds, categoryId, limit);
  } catch {
    // An unavailable section is hidden, not an error on the profile.
    return computeRelatedCreators(
      await createClient(),
      profileId,
      referenceSkillIds,
      categoryId,
      limit,
    ).catch((): RelatedCreatorItem[] => []);
  }
}

const getCachedRelatedCreators = unstable_cache(
  async (
    profileId: string,
    referenceSkillIds: number[],
    categoryId: number | null,
    limit: number,
  ) => {
    const supabase = createPublicReadOnlyClient();
    if (!supabase) {
      throw new Error("The public Supabase client is not configured");
    }
    return computeRelatedCreators(supabase, profileId, referenceSkillIds, categoryId, limit);
  },
  ["related-creators-v1"],
  { revalidate: RELATED_REVALIDATE_SECONDS, tags: ["related"] },
);

async function computeRelatedCreators(
  supabase: Awaited<ReturnType<typeof createClient>>,
  profileId: string,
  referenceSkillIds: number[],
  categoryId: number | null,
  limit: number,
): Promise<RelatedCreatorItem[]> {
  const hydrateCap = Math.max(limit * 4, 24);

  // 1. Skill-overlap candidates, and 2. the same-category fill so creators with
  //    few skills still get neighbours. Neither depends on the other.
  //    A failed read throws, so it is never cached as "nothing related".
  const [skillLinksResponse, categoryRowsResponse] = await Promise.all([
    referenceSkillIds.length > 0
      ? supabase
          .from("profile_skills")
          .select("profile_id, skill_id")
          .in("skill_id", referenceSkillIds)
          .limit(1000)
      : Promise.resolve({ data: [], error: null }),
    categoryId !== null
      ? supabase
          .from("profiles")
          .select("id")
          .eq("category_id", categoryId)
          .eq("moderation_status", "approved")
          .not("username", "is", null)
          .neq("id", profileId)
          // Surface the strongest creators in the category fallback instead of
          // an arbitrary heap-order slice once the category grows past hydrateCap.
          .order("score", { ascending: false })
          .limit(hydrateCap)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (skillLinksResponse.error || categoryRowsResponse.error) {
    throw new Error("Related creators are unavailable");
  }

  const sharedCounts = tallySharedSkills(
    (
      (skillLinksResponse.data || []) as Array<{ profile_id: string; skill_id: number }>
    ).map((row) => ({ entityId: row.profile_id, skillId: row.skill_id })),
    referenceSkillIds,
    profileId,
  );

  const candidateIds = new Set<string>(
    Array.from(sharedCounts.keys())
      .sort((a, b) => (sharedCounts.get(b) || 0) - (sharedCounts.get(a) || 0))
      .slice(0, hydrateCap),
  );

  for (const row of (categoryRowsResponse.data || []) as Array<{ id: string }>) {
    candidateIds.add(row.id);
  }

  if (candidateIds.size === 0) {
    return [];
  }

  // 3. Hydrate candidate profiles (public only), and who clears the listing
  //    bar: an empty profile is never suggested as "similar".
  const [{ data: profileRows, error: profilesError }, listedUserIds] = await Promise.all([
    supabase
      .from("profiles")
      .select(
        "id, user_id, username, name, headline, avatar_url, city, country_id, category_id, created_at, moderation_status, open_to",
      )
      .in("id", Array.from(candidateIds))
      .not("username", "is", null),
    loadListedUserIds(supabase),
  ]);

  if (profilesError) {
    throw new Error(profilesError.message);
  }

  const candidates = ((profileRows || []) as RelatedCreatorRow[]).filter(
    (row) =>
      row.id !== profileId &&
      row.username !== null &&
      isPublicModerationStatus(row.moderation_status) &&
      (!listedUserIds || listedUserIds.has(row.user_id)),
  );

  if (candidates.length === 0) {
    return [];
  }

  // 4. Rank by skill overlap, then same-category, then recency.
  const ranked = rankRelatedCreators(
    candidates.map((row) => ({
      id: row.id,
      sharedSkillCount: sharedCounts.get(row.id) || 0,
      sameCategory: categoryId !== null && row.category_id === categoryId,
      createdAt: row.created_at,
      row,
    })),
    limit,
  );

  if (ranked.length === 0) {
    return [];
  }

  // 5. Resolve display details (skills, country, category) in batched queries.
  const rankedIds = ranked.map((item) => item.id);
  const countryIds = Array.from(
    new Set(
      ranked
        .map((item) => item.row.country_id)
        .filter((value): value is number => typeof value === "number"),
    ),
  );
  const categoryIds = Array.from(
    new Set(
      ranked
        .map((item) => item.row.category_id)
        .filter((value): value is number => typeof value === "number"),
    ),
  );

  const [skillsResponse, countriesResponse, categoriesResponse] =
    await Promise.all([
      supabase
        .from("profile_skills")
        .select("profile_id, skill_id, skills ( name )")
        .in("profile_id", rankedIds),
      countryIds.length > 0
        ? supabase.from("countries").select("id, name").in("id", countryIds)
        : Promise.resolve({ data: [] }),
      categoryIds.length > 0
        ? supabase
            .from("profile_categories")
            .select("id, name")
            .in("id", categoryIds)
        : Promise.resolve({ data: [] }),
    ]);

  const technologiesByProfile = new Map<
    string,
    Array<{ id: number; name: string }>
  >();
  for (const relation of (skillsResponse.data || []) as Array<{
    profile_id: string;
    skill_id: number;
    skills: { name?: string | null } | Array<{ name?: string | null }> | null;
  }>) {
    const name = getRelationName(relation.skills);
    if (!name) {
      continue;
    }
    const list = technologiesByProfile.get(relation.profile_id) || [];
    list.push({ id: relation.skill_id, name });
    technologiesByProfile.set(relation.profile_id, list);
  }

  const countryNameById = new Map(
    ((countriesResponse.data || []) as Array<{ id: number; name: string }>).map(
      (row) => [row.id, row.name],
    ),
  );
  const categoryNameById = new Map(
    ((categoriesResponse.data || []) as Array<{ id: number; name: string }>).map(
      (row) => [row.id, row.name],
    ),
  );

  return ranked.map(({ row }) => ({
    username: row.username as string,
    name: row.name,
    headline: row.headline,
    avatar_url: row.avatar_url,
    categoryName:
      row.category_id !== null
        ? categoryNameById.get(row.category_id) ?? null
        : null,
    countryName:
      row.country_id !== null
        ? countryNameById.get(row.country_id) ?? null
        : null,
    city: row.city,
    technologies: technologiesByProfile.get(row.id) || [],
    openTo: normalizeOpenTo(row.open_to),
  }));
}

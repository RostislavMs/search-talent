import type { Metadata } from "next";
import {
  createLocalePath,
  locales,
  xDefaultLocale,
  type Locale,
} from "@/lib/i18n/config";
import { isProfileListed } from "@/lib/constants/visibility";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { toPlainText } from "@/lib/plain-text";

export function getSiteUrl() {
  return process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
}

export function getMetadataBase() {
  return new URL(getSiteUrl());
}

/**
 * Serialize a value as JSON-LD safe to embed inside a <script> tag.
 *
 * Why: `JSON.stringify` does not escape `</script>` or other HTML/JSON-in-HTML
 * hazards. User-controlled fields (article title, profile name, etc.) flow
 * into our JSON-LD blocks, so an unescaped `</script>` would terminate the
 * script element early and turn into stored XSS — and also break Google rich
 * results parsing.
 */
const JSON_LD_DANGEROUS_CHARS = new RegExp("[<>&" + String.fromCharCode(0x2028) + String.fromCharCode(0x2029) + "]", "g");
const JSON_LD_ESCAPES: Record<string, string> = {
  "<": "\\u003c",
  ">": "\\u003e",
  "&": "\\u0026",
  " ": "\\u2028",
  " ": "\\u2029",
};

export function safeJsonLd(value: unknown) {
  return JSON.stringify(value).replace(
    JSON_LD_DANGEROUS_CHARS,
    (char) => JSON_LD_ESCAPES[char] ?? char,
  );
}

/**
 * Open Graph object type. Every page used to ship `website`, which told social
 * and AI crawlers that an article was a generic site page — `article` and
 * `profile` carry the extra properties (published/modified time, author) those
 * consumers actually read.
 */
export type OpenGraphKind = "website" | "article" | "profile";

/**
 * The hreflang cluster for a route, as ordered `(hreflang, absolute URL)` pairs.
 *
 * Shared by the page metadata and the sitemap on purpose. Crawlers read both
 * sources and merge them, so a cluster declared in the HTML that disagrees with
 * the one declared in the sitemap invalidates the whole group: the merged set
 * ends up with two pages for the same language and two different `x-default`
 * targets, and the return-tags stop lining up.
 *
 * `availableLocales` narrows the cluster to the locales that carry their own
 * version of the content. An untranslated article is still *served* under the
 * other locale — a reader who followed the link gets the primary language — but
 * that URL is `noindex`, stays out of the sitemap, and must therefore never
 * appear in anyone's hreflang cluster either.
 */
export function buildHreflangAlternates(
  route: string,
  availableLocales?: readonly Locale[],
  baseUrl: URL = getMetadataBase(),
): Array<{ locale: Locale | "x-default"; href: string }> {
  const available = availableLocales
    ? locales.filter((locale) => availableLocales.includes(locale))
    : locales;

  if (available.length === 0) {
    return [];
  }

  // x-default has to name a URL that exists: when the default target is the
  // locale that is missing, the remaining version is the only sensible one.
  const defaultTarget = available.includes(xDefaultLocale)
    ? xDefaultLocale
    : available[0];

  const hrefFor = (locale: Locale) =>
    new URL(createLocalePath(locale, route), baseUrl).toString();

  return [
    ...available.map((locale) => ({ locale, href: hrefFor(locale) })),
    { locale: "x-default" as const, href: hrefFor(defaultTarget) },
  ];
}

export function buildMetadata({
  locale,
  pathname,
  title,
  description,
  noindex = false,
  feeds,
  canonicalOverride,
  absoluteTitle = false,
  ogType = "website",
  publishedTime,
  modifiedTime,
  authors,
  section,
  hreflangLocales,
}: {
  locale: Locale;
  pathname: string;
  title: string;
  description: string;
  noindex?: boolean;
  /** RSS feeds advertised via `<link rel="alternate" type="application/rss+xml">`. */
  feeds?: Array<{ url: string; title: string }>;
  /**
   * Point the canonical at a different path than the one being rendered. Used
   * where two routes legitimately serve the same entity (a news post is
   * reachable under both /articles/<slug> and /news/<slug>) and only one of
   * them should be the indexed URL.
   */
  canonicalOverride?: string;
  /**
   * Treat `title` as final and skip the root layout's `%s | SearchTalent`
   * template. Detail pages pass a title already composed by `composeSeoTitle`,
   * which decides for itself whether the brand suffix fits.
   */
  absoluteTitle?: boolean;
  ogType?: OpenGraphKind;
  /** `article:published_time` — ISO string. Only read when ogType is "article". */
  publishedTime?: string | null;
  /** `article:modified_time` — ISO string. Only read when ogType is "article". */
  modifiedTime?: string | null;
  /** `article:author` — absolute profile URLs or plain names. */
  authors?: string[];
  /** `article:section` — the content category. */
  section?: string | null;
  /**
   * Locales that have their own version of this content. Defaults to every
   * locale, which is right for anything the UI merely translates. Pass the real
   * list for content that can exist in one language only (articles) so the HTML
   * cluster matches the sitemap. When the rendered locale is not in the list,
   * the page is a fallback rendering of another language and gets no hreflang at
   * all: advertising a cluster it is not itself a member of is what produces
   * "no return-tag" on the pages it points at.
   */
  hreflangLocales?: readonly Locale[];
}): Metadata {
  const dictionary = getDictionary(locale);
  const canonicalPath = canonicalOverride
    ? createLocalePath(locale, canonicalOverride)
    : createLocalePath(locale, pathname);

  // When the canonical points at another route, the language cluster has to
  // follow it — otherwise hreflang advertises the non-canonical URLs as the
  // localized versions of a page that canonicalizes away from them.
  const hreflangAlternates = buildHreflangAlternates(
    canonicalOverride ?? pathname,
    hreflangLocales,
  );
  const languages =
    // A page outside its own cluster — a locale that is only served as a
    // fallback — must not declare one at all.
    (!hreflangLocales || hreflangLocales.includes(locale)) &&
    hreflangAlternates.length > 0
      ? Object.fromEntries(
          hreflangAlternates.map((alternate) => [
            alternate.locale,
            alternate.href,
          ]),
        )
      : undefined;

  const metadata: Metadata = {
    metadataBase: getMetadataBase(),
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: {
      canonical: canonicalPath,
      ...(languages ? { languages } : {}),
      ...(feeds && feeds.length > 0
        ? {
            types: {
              "application/rss+xml": feeds.map((feed) => ({
                url: feed.url,
                title: feed.title,
              })),
            },
          }
        : {}),
    },
    openGraph: {
      ...(ogType === "article"
        ? {
            type: "article" as const,
            ...(publishedTime ? { publishedTime } : {}),
            ...(modifiedTime ? { modifiedTime } : {}),
            ...(authors && authors.length > 0 ? { authors } : {}),
            ...(section ? { section } : {}),
          }
        : ogType === "profile"
          ? { type: "profile" as const }
          : { type: "website" as const }),
      url: new URL(canonicalPath, getMetadataBase()),
      locale: locale === "uk" ? "uk_UA" : "en_US",
      title,
      description,
      siteName: dictionary.site.name,
      // og:image intentionally omitted here: the file-based `opengraph-image`
      // convention is the single source of truth. The `[locale]` segment image
      // is inherited by every page, and profile/project/article routes override
      // it with a richer, content-specific card. Hardcoding /logo.webp here
      // either duplicated or shadowed those dynamic images.
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      // twitter:image falls back to the file-based og:image (see above).
    },
  };

  metadata.robots = noindex
    ? {
        index: false,
        follow: false,
        nocache: true,
        googleBot: {
          index: false,
          follow: false,
          noimageindex: true,
        },
      }
    : {
        index: true,
        follow: true,
        googleBot: {
          index: true,
          follow: true,
          "max-snippet": -1,
          "max-image-preview": "large",
          "max-video-preview": -1,
        },
      };

  return metadata;
}

function normalizeWhitespace(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function truncateText(value: string, maxLength: number) {
  const normalized = normalizeWhitespace(value);

  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function joinList(values: string[]) {
  return values.filter(Boolean).join(", ");
}

/**
 * Roughly where Google stops *displaying* a SERP title. Used to decide whether
 * the brand suffix earns its space — not to cut the author's title.
 */
const SEO_TITLE_DISPLAY_MAX = 60;

/**
 * Guard against pathological input only. Google indexes the whole title tag, so
 * there is no SEO reason to clip a descriptive title — this exists so a
 * runaway value can't ship a kilobyte-long `<title>`.
 */
const SEO_TITLE_CEILING = 120;

/**
 * Compose a detail-page title.
 *
 * The defect this fixes was never that authored titles are descriptive — it was
 * that the root layout's `%s | SearchTalent` template appended 15 characters of
 * boilerplate on top, so the brand name survived in the SERP while the
 * keyword-bearing tail of the real title got cut. So: keep the suffix when it
 * fits inside the display width, drop it when the title needs that space, and
 * never truncate the title itself — Google shortens the *display*, but it
 * indexes the full tag, and clipping here would delete indexable keywords
 * outright.
 *
 * Returns an `absolute` title so the root template does not re-append the suffix.
 */
export function composeSeoTitle(locale: Locale, contentTitle: string) {
  const siteName = getDictionary(locale).site.name;
  const normalized = normalizeWhitespace(contentTitle);
  const suffixed = `${normalized} | ${siteName}`;

  return suffixed.length <= SEO_TITLE_DISPLAY_MAX
    ? suffixed
    : truncateText(normalized, SEO_TITLE_CEILING);
}

function getWorkFormatLabel(locale: Locale, value: string) {
  const dictionary = getDictionary(locale);

  switch (value) {
    case "remote":
      return dictionary.forms.workFormatRemote;
    case "hybrid":
      return dictionary.forms.workFormatHybrid;
    case "office":
      return dictionary.forms.workFormatOffice;
    default:
      return value;
  }
}

export function buildFaqSchema(items: Array<{ question: string; answer: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };
}

export function buildAutoProfileSeoParagraph({
  locale,
  projectCount,
  topTechnologies,
  experienceYears,
  workFormats,
}: {
  locale: Locale;
  projectCount: number;
  topTechnologies: string[];
  experienceYears: number | null;
  workFormats: string[] | null;
}) {
  const technologiesLabel = topTechnologies.length > 0
    ? joinList(topTechnologies.slice(0, 3))
    : locale === "uk"
      ? "різних технологій"
      : "multiple technologies";
  const workFormatLabel =
    workFormats && workFormats.length > 0
      ? joinList(workFormats.map((item) => getWorkFormatLabel(locale, item)))
      : locale === "uk"
        ? "різні формати співпраці"
        : "multiple work formats";
  const experienceLabel =
    experienceYears !== null
      ? locale === "uk"
        ? `${experienceYears} років досвіду.`
        : `${experienceYears} years experience.`
      : locale === "uk"
        ? "Досвід вказано у профілі."
        : "Experience details are listed on the profile.";

  if (locale === "uk") {
    return `${projectCount} проєктів із використанням ${technologiesLabel}. ${experienceLabel} Доступний для ${workFormatLabel}.`;
  }

  return `${projectCount} projects using ${technologiesLabel}. ${experienceLabel} Available for ${workFormatLabel}.`;
}

export function buildProfilePageMetadata({
  locale,
  pathname,
  name,
  role,
  country,
  projectCount,
  bio,
  fallbackParagraph,
  noindex = false,
}: {
  locale: Locale;
  pathname: string;
  name: string | null;
  role: string | null;
  country: string | null;
  projectCount: number;
  bio: string | null;
  fallbackParagraph: string | null;
  noindex?: boolean;
}) {
  const titleName = name || (locale === "uk" ? "Фахівець" : "Specialist");
  const rawRoleLabel = role || (locale === "uk" ? "IT-фахівець" : "IT specialist");
  // The role is free text on the profile ("Full-Stack Developer | Vibe-Coder"),
  // so clamp the variable half of the template rather than the composed title —
  // that way the person's name, the primary keyword here, always survives. Same
  // approach `buildProjectPageMetadata` takes with the project name.
  const roleLabel = truncateText(rawRoleLabel, 40);
  const title =
    locale === "uk"
      ? `${titleName} — портфоліо ${roleLabel}`
      : `${titleName} — ${roleLabel} Portfolio`;
  // The bio is rich text, so it arrives wrapped in `<p>` tags. Left unstripped
  // it shipped a description that literally opened with "&lt;p&gt;" in the SERP
  // snippet and the OG card.
  const descriptionSource = toPlainText(bio) || fallbackParagraph || "";
  const fallback =
    locale === "uk"
      ? `${roleLabel}${country ? ` з ${country}` : ""}. ${projectCount} проєктів у портфоліо на SearchTalent.`
      : `${roleLabel}${country ? ` from ${country}` : ""}. ${projectCount} projects in portfolio on SearchTalent.`;
  const description = truncateText(descriptionSource || fallback, 155);

  return buildMetadata({
    locale,
    pathname,
    title: composeSeoTitle(locale, title),
    absoluteTitle: true,
    description,
    noindex,
    ogType: "profile",
  });
}

export function buildProjectPageMetadata({
  locale,
  pathname,
  projectTitle,
  topTechnologies,
  authorName,
  category,
  descriptionText,
  noindex = false,
}: {
  locale: Locale;
  pathname: string;
  projectTitle: string | null;
  topTechnologies: string[];
  authorName: string | null;
  category: string | null;
  descriptionText: string | null;
  noindex?: boolean;
}) {
  const safeTitle = projectTitle || (locale === "uk" ? "Проєкт" : "Project");
  const safeAuthor = authorName || (locale === "uk" ? "автором" : "the author");
  const hasTech = topTechnologies.length > 0;
  const topTech = topTechnologies[0] || (locale === "uk" ? "сучасним стеком" : "modern tools");
  const stack = joinList(topTechnologies.slice(0, 3));
  const categoryLabel = category || (locale === "uk" ? "IT-проєкт" : "IT project");
  // The project name is the primary keyword and must stay readable at the
  // front of the SERP snippet, so clamp it before appending stack/author —
  // otherwise a long title + tech + author + " | SearchTalent" runs to 150+
  // chars and the keyword gets truncated away. (The description is already
  // clamped to 155 below; titles had no guard at all.)
  const clampedTitle = truncateText(safeTitle, 50);
  const title =
    locale === "uk"
      ? hasTech
        ? `${clampedTitle} — ${topTech}, автор ${safeAuthor}`
        : `${clampedTitle} — проєкт від ${safeAuthor}`
      : hasTech
        ? `${clampedTitle} — ${topTech} by ${safeAuthor}`
        : `${clampedTitle} by ${safeAuthor}`;
  // Only mention the stack when the project actually lists technologies —
  // otherwise the genitive "на стеку <stack>" template collides with the
  // "сучасним стеком" fallback and reads as "на стеку сучасним стеком".
  const fallback =
    locale === "uk"
      ? hasTech
        ? `${categoryLabel} на стеку ${stack}. Портфоліо на SearchTalent.`
        : `${categoryLabel}. Портфоліо на SearchTalent.`
      : hasTech
        ? `${categoryLabel} built with ${stack}. Portfolio on SearchTalent.`
        : `${categoryLabel}. Portfolio on SearchTalent.`;
  const description = truncateText(toPlainText(descriptionText) || fallback, 155);

  return buildMetadata({
    locale,
    pathname,
    title: composeSeoTitle(locale, title),
    absoluteTitle: true,
    description,
    noindex,
  });
}

export function buildArticlePageMetadata({
  locale,
  pathname,
  title,
  excerpt,
  noindex = false,
  canonicalOverride,
  publishedTime,
  modifiedTime,
  authors,
  section,
  hreflangLocales,
}: {
  locale: Locale;
  pathname: string;
  title: string | null;
  excerpt: string | null;
  noindex?: boolean;
  canonicalOverride?: string;
  publishedTime?: string | null;
  modifiedTime?: string | null;
  authors?: string[];
  section?: string | null;
  /** Locales this article has its own version in — see `buildMetadata`. */
  hreflangLocales?: readonly Locale[];
}) {
  return buildMetadata({
    locale,
    pathname,
    canonicalOverride,
    hreflangLocales,
    title: composeSeoTitle(
      locale,
      title || (locale === "uk" ? "Стаття" : "Article"),
    ),
    absoluteTitle: true,
    ogType: "article",
    publishedTime,
    modifiedTime,
    authors,
    section,
    description: truncateText(
      toPlainText(excerpt) ||
        (locale === "uk"
          ? "Технічна стаття та матеріали спільноти SearchTalent."
          : "Technical article and community writing from SearchTalent."),
      155,
    ),
    noindex,
  });
}

export function buildTalentCategoryMetadata({
  locale,
  pathname,
  role,
  count,
  noindex = false,
}: {
  locale: Locale;
  pathname: string;
  role: string;
  count: number;
  noindex?: boolean;
}) {
  const title =
    locale === "uk"
      ? `${role} — портфоліо та фахівці`
      : `${role} Portfolios & Talents`;
  // count is shown in parentheses (not "Browse 0 …") so the copy stays correct
  // for an empty category and dodges uk/en plural agreement entirely.
  const countSuffix = count > 0 ? ` (${count})` : "";
  const description =
    locale === "uk"
      ? `Профілі фахівців у категорії ${role}${countSuffix}. Реальні проєкти, стек технологій і публічні портфоліо на SearchTalent.`
      : `${role} talent portfolios${countSuffix}. Real projects, tech stacks, and public profiles on SearchTalent.`;

  return buildMetadata({
    locale,
    pathname,
    title: composeSeoTitle(locale, title),
    absoluteTitle: true,
    description,
    noindex,
  });
}

export function buildTechnologyTalentsMetadata({
  locale,
  pathname,
  technology,
  count,
  noindex = false,
}: {
  locale: Locale;
  pathname: string;
  technology: string;
  count: number;
  noindex?: boolean;
}) {
  const title =
    locale === "uk"
      ? `${technology} — фахівці з реальними портфоліо`
      : `${technology} Talents with Real Portfolios`;
  const countSuffix = count > 0 ? ` (${count})` : "";
  const description =
    locale === "uk"
      ? `Фахівці, які працюють з ${technology}${countSuffix}. Реальні проєкти, стек технологій і кейси на SearchTalent.`
      : `Specialists working with ${technology}${countSuffix}. Real projects, stacks, and portfolios on SearchTalent.`;

  return buildMetadata({
    locale,
    pathname,
    title: composeSeoTitle(locale, title),
    absoluteTitle: true,
    description,
    noindex,
  });
}

export function buildProjectsTagMetadata({
  locale,
  pathname,
  technology,
  count,
  noindex = false,
}: {
  locale: Locale;
  pathname: string;
  technology: string;
  count: number;
  noindex?: boolean;
}) {
  const title =
    locale === "uk"
      ? `${technology} — IT-проєкти з публічним портфоліо`
      : `${technology} IT Projects & Portfolios`;
  const countSuffix = count > 0 ? ` (${count})` : "";
  const description =
    locale === "uk"
      ? `Публічні IT-проєкти зі стеком ${technology}${countSuffix}. Скриншоти, контекст виконання та автори на SearchTalent.`
      : `Public IT projects built with ${technology}${countSuffix}. Screenshots, delivery context, and creators on SearchTalent.`;

  return buildMetadata({
    locale,
    pathname,
    title: composeSeoTitle(locale, title),
    absoluteTitle: true,
    description,
    noindex,
  });
}

export function buildArticleCategoryMetadata({
  locale,
  pathname,
  categoryName,
  noindex = false,
}: {
  locale: Locale;
  pathname: string;
  categoryName: string;
  noindex?: boolean;
}) {
  const title =
    locale === "uk"
      ? `${categoryName} — статті та матеріали`
      : `${categoryName} — Articles & Guides`;
  const description =
    locale === "uk"
      ? `Читайте свіжі матеріали у категорії ${categoryName}: гайди, поради й кейси від спільноти SearchTalent.`
      : `Read the latest articles in the ${categoryName} category: guides, insights, and case studies from the SearchTalent community.`;

  return buildMetadata({
    locale,
    pathname,
    title: composeSeoTitle(locale, title),
    absoluteTitle: true,
    description,
    noindex,
  });
}

/* ------------------------------------------------------------------ */
/*  Schema.org JSON-LD helpers                                        */
/* ------------------------------------------------------------------ */

/**
 * Maps our two-letter locale to a BCP-47 language tag for schema.org
 * `inLanguage`. Kept separate from the `uk_UA`/`en_US` form used for
 * `og:locale` (Open Graph uses underscores, schema.org uses hyphens).
 */
export function toBcp47(locale: Locale) {
  return locale === "uk" ? "uk-UA" : "en-US";
}

export function buildOrganizationSchema() {
  const siteUrl = getSiteUrl();
  // `sameAs` (official social profiles) is intentionally omitted rather than
  // emitted as an empty array: an empty `sameAs` adds nothing to the entity
  // graph and Google's Rich Results test flags it. Add the platform's real
  // social URLs here once they exist.
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "SearchTalent",
    url: siteUrl,
    logo: `${siteUrl}/favicon.webp`,
    description:
      "SearchTalent — a community platform where developers, designers, and IT specialists publish portfolios, projects, and articles.",
  };
}

/**
 * A company page (hiring 8.1). The entity is the company itself, so `url` is
 * its own website when it has one and the SearchTalent page is
 * `mainEntityOfPage`. Only emitted for pages that are indexable (verified).
 */
export function buildCompanySchema({
  type,
  name,
  pageUrl,
  website,
  logoUrl,
  description,
  city,
  countryName,
}: {
  type: "company" | "school";
  name: string;
  pageUrl: string;
  website: string | null;
  logoUrl: string | null;
  description: string | null;
  city: string | null;
  countryName: string | null;
}) {
  const address =
    city || countryName
      ? {
          "@type": "PostalAddress" as const,
          ...(city ? { addressLocality: city } : {}),
          ...(countryName ? { addressCountry: countryName } : {}),
        }
      : null;

  return {
    "@context": "https://schema.org",
    "@type": type === "school" ? "EducationalOrganization" : "Organization",
    name,
    url: website || pageUrl,
    mainEntityOfPage: pageUrl,
    ...(logoUrl ? { logo: logoUrl } : {}),
    ...(description ? { description: truncateText(description, 500) } : {}),
    ...(website ? { sameAs: [website] } : {}),
    ...(address ? { address } : {}),
  };
}

/**
 * A vacancy (hiring 8.2) as Google for Jobs reads it. Only emitted while the
 * vacancy is open and posted by a verified company (isVacancyIndexable):
 * Google penalises job markup that outlives the job.
 *
 * Pay goes in as baseSalary only by the hour or the month — schema.org has no
 * unit for a fixed project budget. A remote vacancy is TELECOMMUTE, limited
 * to its country when one is given; an office or hybrid one has a place.
 */
export function buildJobPostingSchema({
  title,
  descriptionHtml,
  pageUrl,
  datePosted,
  validThrough,
  employmentTypes,
  company,
  city,
  countryName,
  remoteOnly,
  pay,
  inLanguage,
  skills,
}: {
  title: string;
  descriptionHtml: string;
  pageUrl: string;
  datePosted: string;
  validThrough: string;
  employmentTypes: string[];
  company: { name: string; pageUrl: string; website: string | null; logoUrl: string | null };
  city: string | null;
  countryName: string | null;
  remoteOnly: boolean;
  pay: { min: number; max: number; currency: string; period: "hour" | "month" | "project" } | null;
  inLanguage: string;
  skills: string[];
}) {
  const address =
    city || countryName
      ? {
          "@type": "PostalAddress" as const,
          ...(city ? { addressLocality: city } : {}),
          ...(countryName ? { addressCountry: countryName } : {}),
        }
      : null;

  const location = remoteOnly
    ? {
        jobLocationType: "TELECOMMUTE",
        ...(countryName
          ? { applicantLocationRequirements: { "@type": "Country", name: countryName } }
          : {}),
      }
    : address
      ? { jobLocation: { "@type": "Place", address } }
      : {};

  const salary =
    pay && pay.period !== "project"
      ? {
          baseSalary: {
            "@type": "MonetaryAmount",
            currency: pay.currency.toUpperCase(),
            value: {
              "@type": "QuantitativeValue",
              ...(pay.min === pay.max
                ? { value: pay.min }
                : { minValue: pay.min, maxValue: pay.max }),
              unitText: pay.period === "hour" ? "HOUR" : "MONTH",
            },
          },
        }
      : {};

  return {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title,
    description: descriptionHtml,
    url: pageUrl,
    datePosted,
    validThrough,
    employmentType: employmentTypes.length === 1 ? employmentTypes[0] : employmentTypes,
    hiringOrganization: {
      "@type": "Organization",
      name: company.name,
      sameAs: company.website || company.pageUrl,
      ...(company.logoUrl ? { logo: company.logoUrl } : {}),
    },
    ...location,
    ...salary,
    ...(skills.length > 0 ? { skills: skills.join(", ") } : {}),
    inLanguage,
    directApply: false,
  };
}

export function buildWebSiteSchema() {
  const siteUrl = getSiteUrl();
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "SearchTalent",
    url: siteUrl,
    // The site publishes every public page in both English and Ukrainian.
    inLanguage: ["en-US", "uk-UA"],
    description:
      "Community platform to discover specialists, explore portfolios, and follow developers and designers.",
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${siteUrl}/en/talents?q={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    },
  };
}

function normalizeSameAsUrl(value: string | null | undefined, prefix?: string) {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();

  if (!trimmed) {
    return null;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  if (!prefix) {
    return null;
  }

  const handle = trimmed.replace(/^@+/, "");
  return `${prefix}${handle}`;
}

export function buildPersonSchema({
  name,
  username,
  headline,
  avatarUrl,
  skills,
  url,
  sameAs,
  languages,
  currentPosition,
  mostRecentEducation,
}: {
  name: string | null;
  username: string | null;
  headline: string | null;
  avatarUrl: string | null;
  skills: string[];
  url: string;
  sameAs?: string[];
  languages?: string[];
  currentPosition?: { position: string | null; company: string | null } | null;
  mostRecentEducation?: { institution: string | null; degree: string | null } | null;
}) {
  const siteUrl = getSiteUrl();
  const cleanSameAs = (sameAs || []).filter(
    (value): value is string => Boolean(value),
  );
  const cleanLanguages = (languages || []).filter(Boolean);
  const image =
    avatarUrl
      ? {
          "@type": "ImageObject" as const,
          url: avatarUrl,
        }
      : null;
  const worksFor =
    currentPosition && currentPosition.company
      ? {
          "@type": "Organization" as const,
          name: currentPosition.company,
          ...(currentPosition.position ? { roleName: currentPosition.position } : {}),
        }
      : null;
  const alumniOf =
    mostRecentEducation && mostRecentEducation.institution
      ? {
          "@type": "EducationalOrganization" as const,
          name: mostRecentEducation.institution,
          ...(mostRecentEducation.degree ? { description: mostRecentEducation.degree } : {}),
        }
      : null;

  return {
    "@context": "https://schema.org",
    "@type": "Person",
    name: name || username || "Specialist",
    url,
    ...(headline ? { jobTitle: headline } : {}),
    ...(image ? { image } : {}),
    ...(skills.length > 0 ? { knowsAbout: skills } : {}),
    ...(cleanSameAs.length > 0 ? { sameAs: cleanSameAs } : {}),
    ...(cleanLanguages.length > 0 ? { knowsLanguage: cleanLanguages } : {}),
    ...(worksFor ? { worksFor } : {}),
    ...(alumniOf ? { alumniOf } : {}),
    memberOf: {
      "@type": "Organization",
      name: "SearchTalent",
      url: siteUrl,
    },
  };
}

export function buildPersonSameAs({
  website,
  github,
  twitter,
  linkedin,
}: {
  website: string | null;
  github: string | null;
  twitter: string | null;
  linkedin: string | null;
}) {
  return [
    normalizeSameAsUrl(website),
    normalizeSameAsUrl(github, "https://github.com/"),
    normalizeSameAsUrl(twitter, "https://twitter.com/"),
    normalizeSameAsUrl(linkedin, "https://www.linkedin.com/in/"),
  ].filter((value): value is string => Boolean(value));
}

export function buildProfilePageSchema({
  url,
  person,
  dateCreated,
  dateModified,
  inLanguage,
}: {
  url: string;
  person: ReturnType<typeof buildPersonSchema>;
  dateCreated: string | null;
  dateModified: string | null;
  inLanguage?: string | null;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    url,
    ...(inLanguage ? { inLanguage } : {}),
    mainEntity: person,
    ...(dateCreated ? { dateCreated } : {}),
    ...(dateModified ? { dateModified } : {}),
  };
}

export function buildProjectSchema({
  title,
  description,
  url,
  imageUrl,
  authorName,
  authorUrl,
  technologies,
  dateCreated,
  dateModified,
  demoUrl,
  codeRepository,
  inLanguage,
}: {
  title: string;
  description: string | null;
  url: string;
  imageUrl: string | null;
  authorName: string | null;
  authorUrl: string | null;
  technologies: string[];
  dateCreated: string | null;
  dateModified?: string | null;
  demoUrl?: string | null;
  codeRepository?: string | null;
  inLanguage?: string | null;
}) {
  const creator = authorName
    ? {
        "@type": "Person" as const,
        name: authorName,
        ...(authorUrl ? { url: authorUrl } : {}),
      }
    : null;
  const image = imageUrl
    ? {
        "@type": "ImageObject" as const,
        url: imageUrl,
      }
    : null;

  return {
    "@context": "https://schema.org",
    "@type": "CreativeWork",
    name: title,
    ...(description ? { description } : {}),
    url,
    ...(inLanguage ? { inLanguage } : {}),
    ...(demoUrl ? { sameAs: demoUrl } : {}),
    ...(image ? { image } : {}),
    ...(creator ? { creator, author: creator } : {}),
    ...(technologies.length > 0
      ? { keywords: technologies.join(", "), about: technologies }
      : {}),
    ...(codeRepository ? { codeRepository } : {}),
    ...(dateCreated ? { dateCreated } : {}),
    ...(dateModified ? { dateModified } : {}),
  };
}

export function buildArticleSchema({
  title,
  excerpt,
  url,
  imageUrl,
  authorName,
  authorUrl,
  datePublished,
  dateModified,
  articleSection,
  keywords,
  wordCount,
  inLanguage,
}: {
  title: string;
  excerpt: string | null;
  url: string;
  imageUrl: string | null;
  authorName: string | null;
  authorUrl: string | null;
  datePublished: string | null;
  dateModified: string | null;
  articleSection?: string | null;
  keywords?: string[];
  wordCount?: number | null;
  inLanguage?: string | null;
}) {
  const siteUrl = getSiteUrl();
  const image = imageUrl
    ? {
        "@type": "ImageObject" as const,
        url: imageUrl,
        width: 1200,
        height: 630,
      }
    : null;
  const cleanKeywords = (keywords || []).filter(Boolean);

  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: title,
    ...(excerpt ? { description: excerpt } : {}),
    url,
    mainEntityOfPage: url,
    ...(inLanguage ? { inLanguage } : {}),
    ...(image ? { image } : {}),
    ...(authorName
      ? {
          author: {
            "@type": "Person",
            name: authorName,
            ...(authorUrl ? { url: authorUrl, sameAs: [authorUrl] } : {}),
          },
        }
      : {}),
    publisher: {
      "@type": "Organization",
      name: "SearchTalent",
      url: siteUrl,
      logo: {
        "@type": "ImageObject",
        url: `${siteUrl}/favicon.webp`,
      },
    },
    ...(articleSection ? { articleSection } : {}),
    ...(cleanKeywords.length > 0 ? { keywords: cleanKeywords.join(", ") } : {}),
    ...(typeof wordCount === "number" && wordCount > 0 ? { wordCount } : {}),
    ...(datePublished ? { datePublished } : {}),
    ...(dateModified ? { dateModified } : {}),
  };
}

export function countWords(value: string | null | undefined) {
  if (!value) {
    return 0;
  }

  return value
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0).length;
}

// Filler words (uk + en) dropped when deriving keywords from a title, so the
// result carries topical terms rather than glue words.
const KEYWORD_STOP_WORDS = new Set([
  // English
  "the", "and", "for", "with", "from", "that", "this", "your", "you", "are",
  "was", "how", "what", "why", "when", "who", "which", "into", "onto", "about",
  "over", "under", "more", "less", "than", "then", "them", "they", "its", "our",
  "out", "not", "but", "all", "any", "can", "will", "have", "has", "had",
  // Ukrainian
  "що", "як", "для", "про", "чи", "це", "цей", "ця", "цю", "від", "при",
  "над", "під", "без", "але", "або", "їх", "його", "її", "ми", "ви", "вони",
  "так", "вже", "ще", "бо", "щоб", "який", "яка", "яке", "які", "де", "коли",
]);

/**
 * Derive up to `max` keywords for an article from its title, seeded with any
 * fixed terms (e.g. the category names). Splits the title into words, drops
 * short/filler tokens, and de-duplicates case-insensitively while preserving the
 * seed terms' original casing and order. Locale-agnostic: the caller passes the
 * already-localised title so the keywords match the rendered language.
 */
export function deriveArticleKeywords(
  title: string | null | undefined,
  seed: string[] = [],
  max = 8,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const push = (raw: string) => {
    const value = raw.trim();
    const key = value.toLowerCase();
    if (!value || seen.has(key)) {
      return;
    }
    seen.add(key);
    result.push(value);
  };

  seed.forEach(push);

  (title || "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 3 && !KEYWORD_STOP_WORDS.has(word))
    .forEach(push);

  return result.slice(0, max);
}

/* ------------------------------------------------------------------ */
/*  Indexability predicates — shared by page metadata AND the sitemap  */
/*  so the two can never drift. A page that resolves to `noindex` must  */
/*  never appear in the sitemap (Ahrefs/GSC flag that as an error).     */
/* ------------------------------------------------------------------ */

// A project page is too thin to index below this combined word count.
// Tuned for a portfolio platform: a couple of descriptive sentences (~40 words)
// is enough unique text for a real project page, which also carries non-prose
// signal (tech stack, cover/gallery) that Google sees but this counter doesn't.
// The count spans the description fields AND user-authored GitHub insights (see
// getProjectIndexNarrative). A higher bar (e.g. 150) hid legitimate short-but-
// real projects from search.
export const PROJECT_MIN_CONTENT_WORDS = 40;

type ProjectNarrativeFields = {
  description?: string | null;
  problem?: string | null;
  solution?: string | null;
  results?: string | null;
};

// User-authored GitHub "insight" prose. Always rendered on the page when
// present (unlike `github_readme`, which is display-gated via `showReadme` and
// is synced verbatim from GitHub — duplicate-content risk), so it counts toward
// indexability but NOT toward the marketing meta description.
type ProjectIndexFields = ProjectNarrativeFields & {
  github_contribution?: string | null;
  github_motivation?: string | null;
  github_tech_decisions?: string | null;
  github_learnings?: string | null;
  github_showcase_notes?: string | null;
  github_production_usage?: string | null;
};

/**
 * The marketing narrative used for a project's meta description. Deliberately
 * limited to the descriptive fields so the description stays clean — GitHub
 * insights feed indexability (see `getProjectIndexNarrative`), not this.
 */
export function getProjectNarrative(project: ProjectNarrativeFields): string {
  return [project.description, project.problem, project.solution, project.results]
    .filter((value): value is string => Boolean(value))
    .map((value) => toPlainText(value))
    .filter(Boolean)
    .join(" ");
}

/**
 * The full text a real reader sees on a project page, used for the thin-content
 * (noindex) decision only. Extends the marketing narrative with user-authored
 * GitHub insight fields so a project with a short description but substantial
 * insights is not wrongly hidden from search. Callers that feed this MUST
 * select the github_* fields too, or the page and sitemap will disagree.
 */
export function getProjectIndexNarrative(project: ProjectIndexFields): string {
  const insights = [
    project.github_contribution,
    project.github_motivation,
    project.github_tech_decisions,
    project.github_learnings,
    project.github_showcase_notes,
    project.github_production_usage,
  ]
    .filter((value): value is string => Boolean(value))
    .map((value) => toPlainText(value))
    .filter(Boolean)
    .join(" ");

  return [getProjectNarrative(project), insights].filter(Boolean).join(" ");
}

/** Whether a project has enough narrative to be indexed (and listed in sitemap). */
export function isProjectIndexable(project: ProjectIndexFields): boolean {
  return countWords(getProjectIndexNarrative(project)) >= PROJECT_MIN_CONTENT_WORDS;
}

/**
 * A profile is indexed (and in the sitemap) on the same bar as every other
 * list: enough published work. A bio alone is a page with nothing to show.
 */
export function isProfileIndexable(args: { projectCount: number }): boolean {
  return isProfileListed(args.projectCount);
}

/**
 * A typed `WebPage` subtype for pages whose whole purpose is described by a
 * schema.org page type — `AboutPage` for /about, `ContactPage` for /contacts.
 * Cheap to emit and it tells crawlers what the page is for, which a bare
 * untyped page cannot.
 */
export function buildWebPageSchema({
  type,
  url,
  name,
  description,
  inLanguage,
}: {
  type: "AboutPage" | "ContactPage" | "CollectionPage";
  url: string;
  name: string;
  description?: string | null;
  inLanguage?: string | null;
}) {
  return {
    "@context": "https://schema.org",
    "@type": type,
    url,
    name,
    ...(description ? { description } : {}),
    ...(inLanguage ? { inLanguage } : {}),
    isPartOf: {
      "@type": "WebSite",
      url: getMetadataBase().toString().replace(/\/$/, ""),
      name: "SearchTalent",
    },
  };
}

export function buildBreadcrumbSchema(
  items: Array<{ name: string; url: string }>,
) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/**
 * A summary-page `ItemList` for browse/facet listings (talents, projects,
 * articles). Each element is a `ListItem` whose `url` points at the entity's
 * own detail page — the format Google documents for list pages that link to
 * separate detail pages. Emit it only when there is at least one item so empty
 * facet pages don't ship a useless `numberOfItems: 0` list.
 */
export function buildItemListSchema({
  url,
  name,
  inLanguage,
  items,
}: {
  url?: string;
  name?: string;
  inLanguage?: string | null;
  items: Array<{ url: string; name?: string | null }>;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    ...(url ? { url } : {}),
    ...(name ? { name } : {}),
    ...(inLanguage ? { inLanguage } : {}),
    numberOfItems: items.length,
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      url: item.url,
      ...(item.name ? { name: item.name } : {}),
    })),
  };
}

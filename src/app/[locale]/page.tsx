import type { Metadata } from "next";
import { Suspense } from "react";
import ArticleCard from "@/components/article-card";
import HomeExampleCard from "@/components/home-example-card";
import HomeLivePortfolio from "@/components/home-live-portfolio";
import HomeTopRated from "@/components/home-top-rated";
import SeoFaqSection from "@/components/seo-faq-section";
import { HomeBelowHeroSkeleton } from "@/components/skeletons/home-page-skeleton";
import { HeroExampleSkeleton } from "@/components/skeletons/hero-skeletons";
import { ButtonLink } from "@/components/ui/Button";
import LocalizedLink from "@/components/ui/localized-link";
import ProjectCard from "@/components/project-card";
import ViewerSwitch from "@/components/viewer-switch";
import {
  getHeroExamplePortfolio,
  getHomeRecentWork,
  getVisibleUsernames,
  getLatestArticles,
} from "@/lib/db/marketing";
import { getLeaderboards } from "@/lib/db/leaderboards";
import { isLocale, type Locale } from "@/lib/i18n/config";
import { getDictionary, type Dictionary } from "@/lib/i18n/dictionaries";
import { isRankingReady } from "@/lib/leaderboard-display";
import { getMarketingContent } from "@/lib/marketing-content";
import { beat } from "@/lib/motion";
import {
  buildMetadata,
  buildOrganizationSchema,
  buildWebSiteSchema,
  safeJsonLd,
} from "@/lib/seo";
import { notFound } from "next/navigation";

async function getLocaleValue(params: Promise<{ locale: string }>) {
  const { locale } = await params;

  if (!isLocale(locale)) {
    notFound();
  }

  return locale;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const locale = await getLocaleValue(params);
  const dictionary = getDictionary(locale);

  return buildMetadata({
    locale,
    pathname: "/",
    title: dictionary.metadata.home.title,
    description: dictionary.metadata.home.description,
  });
}

const HERO_SECONDARY_LINK_CLASS =
  "group inline-flex w-full items-center justify-center gap-1.5 rounded-full px-5 py-3 text-base font-medium text-white/75 transition-colors duration-200 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 sm:w-auto";

function HeroSecondaryLink({ href, label }: { href: string; label: string }) {
  return (
    <LocalizedLink href={href} className={HERO_SECONDARY_LINK_CLASS}>
      {label}
      <span
        aria-hidden="true"
        className="inline-block transition-transform duration-200 group-hover:translate-x-1"
      >
        →
      </span>
    </LocalizedLink>
  );
}

/**
 * "See an example" for guests. It points at the same portfolio as the preview
 * card, and the label never changes, so the fallback (browse talents) swaps for
 * the real profile link without moving anything.
 */
async function HeroExampleLink({ dictionary }: { dictionary: Dictionary }) {
  const example = await getHeroExamplePortfolio();

  return (
    <HeroSecondaryLink
      href={example ? `/u/${example.username}` : "/talents"}
      label={dictionary.home.ctaSeeExample}
    />
  );
}

/**
 * The example portfolio, live: the real profile page in miniature. The summary
 * card is only a fallback for when the page itself cannot be loaded.
 */
async function HeroExample({
  dictionary,
  locale,
}: {
  dictionary: Dictionary;
  locale: Locale;
}) {
  const example = await getHeroExamplePortfolio();
  const card = <HomeExampleCard example={example} dictionary={dictionary} />;

  if (!example) {
    return card;
  }

  return (
    <HomeLivePortfolio
      username={example.username}
      locale={locale}
      dictionary={dictionary}
      fallback={card}
    />
  );
}

export default async function LocalizedHomePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const locale = (await getLocaleValue(params)) as Locale;
  const dictionary = getDictionary(locale);

  const organizationSchema = buildOrganizationSchema();
  const webSiteSchema = buildWebSiteSchema();

  return (
    <main className="mx-auto max-w-[90rem] px-0 py-6 sm:px-6 sm:py-10">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(organizationSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(webSiteSchema) }}
      />

      {/*
        The hero headline is static (locale dictionary only — no DB), so it
        renders in the initial HTML and paints as the LCP element immediately,
        instead of waiting behind a Suspense boundary for leaderboard/article
        queries. Only the data-dependent pieces (the example portfolio and the
        sections below the hero) stream in behind Suspense.
      */}
      <section className="bg-brand-hero mx-4 overflow-hidden rounded-2xl border app-border p-5 text-white shadow-[0_30px_80px_rgba(15,23,42,0.22)] sm:mx-0 sm:rounded-hero sm:p-8 md:p-10">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(15rem,0.65fr)] lg:gap-8">
          {/*
            The hero is above the fold, so it enters on a clock (`app-enter`),
            not on scroll: a view timeline would report it as already covered
            and skip straight to the finished state. Transform only — the
            headline is the LCP element and paints at full opacity on the first
            frame, and nothing here moves in a way CLS can see.
          */}
          {/*
            Centred as one block rather than pinning the buttons to the bottom:
            the copy is short now, and a pinned CTA left a hole in the middle.
          */}
          <div className="app-enter flex flex-col items-center justify-center text-center sm:items-start sm:text-left">
            <h1
              style={beat(0)}
              className="font-display max-w-3xl text-4xl font-medium leading-[1.05] tracking-tight md:text-5xl lg:text-6xl"
            >
              {dictionary.home.titleLead}{" "}
              <span className="hero-accent">{dictionary.home.titleAccent}</span>
            </h1>
            {/* Who it is for is said through the work itself (code, design,
                video, 3D) at the start of this line rather than a label of
                professions above the headline. */}
            <p
              style={beat(1)}
              className="mt-4 max-w-2xl text-base leading-7 text-white/85 sm:mt-6 sm:text-lg sm:leading-8"
            >
              {dictionary.home.description}
            </p>

            <div
              style={beat(2)}
              className="mt-8 flex w-full flex-col items-center gap-3 sm:mt-10 sm:w-auto sm:flex-row sm:flex-wrap sm:items-stretch"
            >
              {/* Both states follow the subtitle's two verbs — show your work,
                  style your page: a guest starts the portfolio, a signed-in
                  author adds work or opens the theme editor. Both render here
                  and the browser picks one, so the page stays cacheable. */}
              <ViewerSwitch
                guest={
                  <>
                    <ButtonLink href="/signup" size="lg" className="w-full sm:w-auto">
                      {dictionary.home.ctaCreateProfile}
                    </ButtonLink>
                    <Suspense
                      fallback={
                        <HeroSecondaryLink
                          href="/talents"
                          label={dictionary.home.ctaSeeExample}
                        />
                      }
                    >
                      <HeroExampleLink dictionary={dictionary} />
                    </Suspense>
                  </>
                }
                signedIn={
                  <>
                    <ButtonLink href="/projects/new" size="lg" className="w-full sm:w-auto">
                      {dictionary.home.ctaAddWork}
                    </ButtonLink>
                    <HeroSecondaryLink
                      href="/profile/edit?section=theme"
                      label={dictionary.home.ctaStylePage}
                    />
                  </>
                }
              />
            </div>
            <ViewerSwitch
              guest={
                <p style={beat(3)} className="mt-4 text-sm text-white/65">
                  {dictionary.home.heroNote}
                </p>
              }
              signedIn={null}
            />
          </div>

          {/*
            Deliberately still. The card arrives behind Suspense, so an entrance
            here would play twice — once as the skeleton paints, once as the
            real card lands on top of it — and the copy column's sequence
            already carries the hero's arrival.
          */}
          <div className="lg:self-center">
            <Suspense fallback={<HeroExampleSkeleton />}>
              <HeroExample dictionary={dictionary} locale={locale} />
            </Suspense>
          </div>
        </div>
      </section>

      <Suspense fallback={<HomeBelowHeroSkeleton />}>
        <HomeBelowContent locale={locale} />
      </Suspense>
    </main>
  );
}

async function HomeBelowContent({ locale }: { locale: Locale }) {
  const dictionary = getDictionary(locale);
  const marketing = getMarketingContent(locale);
  // Example links point at profiles (the demo portfolios); one the admin has
  // hidden would open on a "not found", so only those a visitor can see stay.
  const profileHref = /^\/u\/([^/?#]+)$/;
  const linkedUsernames = marketing.home.features.flatMap((item) =>
    item.links.flatMap((link) => profileHref.exec(link.href)?.[1] ?? []),
  );
  const [leaderboards, latestArticles, recentWork, visibleUsernames] = await Promise.all([
    getLeaderboards(),
    getLatestArticles(4, locale),
    getHomeRecentWork(),
    getVisibleUsernames(linkedUsernames),
  ]);
  const features = marketing.home.features.map((item) => {
    const links = item.links.filter((link) => {
      const username = profileHref.exec(link.href)?.[1];
      return !username || visibleUsernames.has(username);
    });
    // Every example gone: point at the catalog instead of leaving the card
    // without anything to check the claim against.
    return links.length === 0 && item.links.length > 0
      ? {
          ...item,
          linksLabel: "",
          links: [{ label: marketing.home.featureExamplesFallback, href: "/talents" }],
        }
      : { ...item, links };
  });
  // Rankings of two or three people are not rankings: until enough creators
  // and projects from different authors qualify, the home shows recent work in
  // that place, and the boards return on their own as people join.
  const showRankings = isRankingReady({
    creators: leaderboards.creators.all.length,
    projects: leaderboards.projects.all.length,
  });

  return (
    <>
      {/* Interest — навіщо це користувачу.
          Motion below the hero is deliberately rationed: only the three card
          rows marked `app-cascade` animate, and their section shells stay put.
          Revealing every section as well read as too much, and a shell the size
          of the viewport moving as one block is the least legible motion on the
          page anyway. Movement only, never text opacity — a mid-flight fade is
          measured as blended colour and turns passing contrast into failures. */}
      <section
        aria-labelledby="home-why-heading"
        className="mt-6 rounded-none app-card p-5 sm:mt-8 sm:rounded-hero sm:p-7"
      >
        <h2
          id="home-why-heading"
          className="font-display text-3xl font-medium tracking-tight text-[color:var(--foreground)] sm:text-4xl"
        >
          {marketing.home.featuresTitle}
        </h2>
        <ul className="app-cascade mt-6 grid gap-4 sm:mt-7 md:grid-cols-2 xl:grid-cols-4">
          {features.map((item, index) => (
            <li
              key={item.title}
              style={beat(index)}
              className="relative flex flex-col overflow-hidden rounded-3xl app-panel p-5"
            >
              <span
                aria-hidden="true"
                className="absolute bottom-6 left-0 top-6 w-0.75 rounded-r-full bg-brand opacity-70"
              />
              <h3 className="text-lg font-semibold text-[color:var(--foreground)]">
                {item.title}
              </h3>
              <p className="mt-1.5 text-sm leading-6 app-muted">{item.description}</p>
              {/* The proof: where the claim can be checked, pinned to the
                  card's foot so the four line up whatever the text length. */}
              <div className="mt-auto pt-4 text-sm">
                {item.showAddress ? (
                  <span className="inline-block max-w-full truncate rounded-full border app-border px-3 py-1 font-mono text-xs text-[color:var(--foreground)]">
                    {marketing.home.featureAddress}
                  </span>
                ) : item.links.length > 0 ? (
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {item.linksLabel ? <span className="app-soft">{item.linksLabel}</span> : null}
                    {item.links.map((link) => (
                      <LocalizedLink
                        key={link.href}
                        href={link.href}
                        className="font-medium text-[color:var(--foreground)] underline underline-offset-4 hover:no-underline"
                      >
                        {link.label}
                      </LocalizedLink>
                    ))}
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>

        {/* "How it works" used to be a section of its own, two tracks of three
            boxed steps. The steps are one line each, so they sit under the
            features as a short "getting started" strip, and the visitor who is
            looking for someone gets a single line instead of a whole track. */}
        <div className="mt-6 flex flex-col gap-4 border-t app-border pt-5 sm:mt-7 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold uppercase tracking-eyebrow app-soft">
              {marketing.home.startTitle}
            </h3>
            <ol className="mt-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:gap-x-6">
              {marketing.home.startSteps.map((step, index) => (
                <li key={step} className="flex items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="font-mono flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full bg-brand-soft px-2 text-xs font-semibold tabular-nums text-brand-on-soft"
                  >
                    {index + 1}
                  </span>
                  <span className="font-medium text-[color:var(--foreground)]">{step}</span>
                </li>
              ))}
            </ol>
          </div>
          <p className="text-sm leading-6 app-muted lg:max-w-sm lg:text-right">
            {marketing.home.seekerLine}{" "}
            <LocalizedLink
              href="/talents"
              className="font-medium text-[color:var(--foreground)] underline underline-offset-4 hover:no-underline"
            >
              {marketing.home.seekerCta}
            </LocalizedLink>
          </p>
        </div>
      </section>

      {/* Desire — соціальний доказ: рейтинги, коли їх є з кого скласти,
          а доти — свіжі роботи. */}
      {showRankings ? (
        <div className="mt-6 sm:mt-10">
          <HomeTopRated
            dictionary={{
              home: dictionary.home,
              common: dictionary.common,
              projectPage: { likes: dictionary.projectPage.likes },
            }}
            creators={leaderboards.creators}
            projects={leaderboards.projects}
            freshCreators={leaderboards.freshCreators}
          />
        </div>
      ) : recentWork.length > 0 ? (
        <section
          aria-labelledby="home-recent-heading"
          className="mt-6 rounded-none app-card p-5 sm:mt-8 sm:rounded-hero sm:p-7"
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2
              id="home-recent-heading"
              className="font-display text-3xl font-medium tracking-tight text-[color:var(--foreground)] sm:text-4xl"
            >
              {dictionary.home.recentWorkTitle}
            </h2>
            <LocalizedLink
              href="/projects"
              className="text-sm font-medium text-[color:var(--foreground)] underline underline-offset-4 hover:no-underline"
            >
              {dictionary.home.recentWorkCta}
            </LocalizedLink>
          </div>
          <div className="app-cascade app-cascade--auto mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {recentWork.map((project) => (
              <ProjectCard key={project.id} dictionary={dictionary} project={project} />
            ))}
          </div>
        </section>
      ) : null}

      {/* Вторинний контент — статті */}
      <section
        aria-labelledby="home-articles-heading"
        className="mt-6 rounded-none app-card p-5 sm:mt-8 sm:rounded-hero sm:p-7"
      >
        <h2
          id="home-articles-heading"
          className="font-display text-3xl font-medium tracking-tight text-[color:var(--foreground)] sm:text-4xl"
        >
          {marketing.home.latestArticlesTitle}
        </h2>

        {/* `--auto` rather than `beat()`: ArticleCard is shared with the feeds
            and takes no style prop, so the stagger index is read off the card's
            position in the row instead. */}
        <div className="app-cascade app-cascade--auto mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {latestArticles.map((article) => (
            <ArticleCard key={article.id} article={article} locale={locale} compact />
          ))}
        </div>
      </section>

      {/* Закриття об'єкцій — FAQ. Deliberately unanimated. */}
      <div className="mt-6 sm:mt-8">
        <SeoFaqSection
          title={marketing.home.faqTitle}
          items={marketing.home.faq}
        />
      </div>
    </>
  );
}

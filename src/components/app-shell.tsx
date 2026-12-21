import type { ReactNode } from "react";
import CookieConsentBanner from "@/components/cookie-consent-banner";
import FirstTouchTracker from "@/components/first-touch-tracker";
import LinkPreviewProvider from "@/components/link-preview-provider";
import RevealObserver from "@/components/motion/reveal-observer";
import SiteFooter from "@/components/site-footer";
import SiteFooterSlot from "@/components/site-footer-slot";
import SiteHeader from "@/components/site-header";
import SitePopup from "@/components/site-popup";
import { ToastProvider } from "@/components/ui/toast";
import { getAppShellData } from "@/lib/app-shell";
import type { Locale } from "@/lib/i18n/config";

/**
 * Header, footer and the site-wide helpers around every page. It renders the
 * same for every visitor — the viewer, theme and cookie consent are read in the
 * browser — so it never stops a page from being cached.
 */
export default async function AppShell({
  children,
  locale,
}: {
  children: ReactNode;
  locale: Locale;
}) {
  const { dictionary, activePopup, sections } = await getAppShellData(locale);

  return (
    <ToastProvider>
      <SiteHeader
        dictionary={{
          site: { name: dictionary.site.name },
          nav: dictionary.nav,
          discussions: { pageTitle: dictionary.discussions.pageTitle },
          mySpace: { editProfile: dictionary.mySpace.editProfile },
          messages: {
            title: dictionary.messages.title,
            openLabel: dictionary.messages.openLabel,
            unreadLabel: dictionary.messages.unreadLabel,
          },
        }}
        sections={sections}
      />
      <div className="flex-1">{children}</div>
      <SiteFooterSlot>
        <SiteFooter dictionary={dictionary} />
      </SiteFooterSlot>
      <CookieConsentBanner />
      <SitePopup popup={activePopup} />
      {/* Renders nothing; with analytics consent, remembers where a guest came
          from and reports it once after sign-up (product metrics). */}
      <FirstTouchTracker />
      {/* Renders nothing until a previewable link is hovered; the card copy
          itself arrives already localized from /api/link-preview, so only the
          loading label crosses into the client bundle. */}
      <LinkPreviewProvider labels={{ loading: dictionary.linkPreview.loading }} />
      {/* Renders nothing; watches for `.app-reveal` / `.app-cascade` anywhere in
          the document and plays their entrance as they reach the viewport. One
          observer for the whole site, so no page needs a client boundary of its
          own to animate. */}
      <RevealObserver />
    </ToastProvider>
  );
}

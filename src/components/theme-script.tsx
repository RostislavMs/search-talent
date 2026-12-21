import { cookieConsentCookieName } from "@/lib/cookie-consent";
import { themeCookieName } from "@/lib/theme";
import { themeChromeColors } from "@/lib/theme-client";
import { viewerCacheKey } from "@/lib/viewer-cache-key";

export default function ThemeScript() {
  const code = `
    (function() {
      try {
        var consentMatch = document.cookie.match(/(?:^|; )${cookieConsentCookieName}=([^;]+)/);
        var preferencesAllowed = false;
        if (consentMatch) {
          try {
            var consent = JSON.parse(decodeURIComponent(consentMatch[1]));
            preferencesAllowed = consent && consent.categories && consent.categories.preferences === true;
          } catch (error) {}
        }

        var theme = 'light';
        if (preferencesAllowed) {
          var themeMatch = document.cookie.match(/(?:^|; )${themeCookieName}=([^;]+)/);
          theme = themeMatch ? decodeURIComponent(themeMatch[1]) : 'light';
        }

        if (theme !== 'dark' && theme !== 'light') theme = 'light';
        document.documentElement.dataset.theme = theme;
        document.documentElement.style.colorScheme = theme;
        // The page is cached for everyone with the light toolbar colour; the
        // meta tag comes after this script, so recolour it once it is parsed.
        if (theme === 'dark') {
          document.addEventListener('DOMContentLoaded', function() {
            var meta = document.querySelector('meta[name="theme-color"]');
            if (meta) meta.setAttribute('content', '${themeChromeColors.dark}');
          });
        }
      } catch (error) {}

      // The header's shape before first paint: the page is cached for
      // everyone, so with a session cookie the header shows placeholders the
      // size of the signed-in icons (the count remembered from the last visit)
      // instead of the sign-in buttons. See lib/viewer-client.
      try {
        if (/(?:^|; )sb-[^=;]*-auth-token/.test(document.cookie)) {
          var shape = '1';
          var cached = window.localStorage.getItem('${viewerCacheKey}');
          if (cached) {
            var viewer = JSON.parse(cached);
            shape = viewer && viewer.messages && viewer.messages.show ? '3' : '2';
          }
          document.documentElement.dataset.viewer = shape;
        }
      } catch (error) {}
    })();
  `;

  return (
    <script
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: code }}
    />
  );
}

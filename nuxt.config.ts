// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  // Nights (owner/GM) and Kitchen Nights were merged into Summary on 2026-12-08; old links land there.
  routeRules: {
    '/this-week': { redirect: '/' },
    '/kitchen-week': { redirect: '/' }
  },
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  css: ['~/assets/css/main.css'],
  app: {
    head: {
      script: [
        // Applies a saved manual light/dark theme choice (see
        // app/composables/useTheme.ts) before first paint, so a user who
        // picked "Dark" doesn't see a flash of the OS-preferred theme while
        // Vue boots. Deliberately outside Vue/Pinia entirely — inline,
        // synchronous, and un-deferred so it runs in <head> before <body>
        // renders. A 'system' choice (or nothing saved) leaves the
        // attribute unset, same as a first-time visitor — main.css's
        // prefers-color-scheme media query then decides, unchanged from
        // before this feature existed.
        {
          innerHTML: `(function(){try{var t=localStorage.getItem('theme-preference');if(t==='light'||t==='dark'){document.documentElement.setAttribute('data-theme',t);}}catch(e){}})();`
        }
      ]
    }
  },
  runtimeConfig: {
    qbo: {
      clientId: process.env.QBO_CLIENT_ID,
      clientSecret: process.env.QBO_CLIENT_SECRET,
      redirectUri: process.env.QBO_REDIRECT_URI,
      environment: process.env.QBO_ENVIRONMENT || 'sandbox',
      // Nightly sync scheduling (see server/plugins/qbo-nightly-sync.ts).
      // Runs at 8:00 AM local (changed from 3:04 AM 2026-08-07, at the
      // user's request, so the previous night's revenue has had time to
      // post before the sync pulls "yesterday"). Urban Hearth's actual
      // location is America/New_York — confirmed with the user, not
      // guessed, since the container's own clock is UTC.
      syncEnabled: process.env.QBO_SYNC_ENABLED !== 'false',
      syncTimeZone: process.env.QBO_SYNC_TIMEZONE || 'America/New_York',
      syncHour: Number(process.env.QBO_SYNC_HOUR ?? 8),
      syncMinute: Number(process.env.QBO_SYNC_MINUTE ?? 0)
    },
    toast: {
      clientId: process.env.TOAST_CLIENT_ID,
      clientSecret: process.env.TOAST_CLIENT_SECRET,
      apiHostname: process.env.TOAST_API_HOSTNAME,
      restaurantGuid: process.env.TOAST_RESTAURANT_GUID
    },
    basicAuth: {
      user: process.env.BASIC_AUTH_USER,
      pass: process.env.BASIC_AUTH_PASS,
      // The shared-password backstop on any address other than the Cloudflare
      // Access hostname (notably restaurant-pulse.fly.dev). Off by default in
      // production since 2026-12-07; local dev always uses Basic Auth. For an
      // emergency (Cloudflare down or misconfigured), turn it on at runtime with
      // `fly secrets set NUXT_BASIC_AUTH_BACKSTOP=true` (the plain name alone is
      // read at build time and does nothing), and unset it afterwards.
      backstop: process.env.BASIC_AUTH_BACKSTOP === 'true'
    },
    cloudflareAccess: {
      // The custom-domain hostname Cloudflare Access gates (e.g.
      // pulse.urbanhearth.net). Requests to any other Host — including the
      // raw *.fly.dev hostname — fall back to Basic Auth instead. Left
      // unset, this feature is a no-op and everything uses Basic Auth, same
      // as before.
      hostname: process.env.CLOUDFLARE_ACCESS_HOSTNAME,
      teamDomain: process.env.CLOUDFLARE_ACCESS_TEAM_DOMAIN,
      aud: process.env.CLOUDFLARE_ACCESS_AUD
    }
  }
})

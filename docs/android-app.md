# Can wordslap be a stand-alone Android app without paying anything?

Investigated December 2026. Short answer: **yes, as an installed web app (free, almost no work); a
sideloaded wrapper APK is also possible for free but adds hassle for little gain; the Play Store is out.**

## Options

### 1. Installed web app (PWA): recommended

Chrome on Android installs a site that has a web app manifest as a real app (a "WebAPK"): its own icon
in the app drawer, its own entry in the recent-apps list, no browser address bar, and it opens straight
into wordslap. Players tap ⋮ → *Install app* (or *Add to home screen*) once.

- Cost: nothing. Updates arrive with every deploy, as they do now.
- Done: the manifest (`src/app/manifest.ts`) now has the icons Chrome's install criteria need (192px
  and 512px, plus a maskable one so Android can shape it), in `public/`. Chromium's own installability
  check reports no errors.
- Chrome no longer needs a service worker for installing from the menu (since Chrome 108); the
  automatic install prompt still wants one with a fetch handler, but the menu route is enough here.
- Limits: needs Chrome (or another browser that makes WebAPKs, like Samsung Internet) on the phone.
  No offline play, which a live multiplayer game can't offer anyway.

### 2. Sideloaded wrapper APK (Trusted Web Activity)

Google's Bubblewrap tool wraps the PWA in a small Android app (a Trusted Web Activity) that shows the
live site full-screen using the phone's Chrome. Free to build; it needs the PWA work from option 1 first.

- Build: `bubblewrap init --manifest https://wordslap9000.vercel.app/manifest.webmanifest`, then
  `bubblewrap build` gives a signed APK. Bubblewrap downloads the JDK and Android SDK itself (no Node
  or Java on this machine today, so it would live in the scratchpad like Node does).
- The site must serve `/.well-known/assetlinks.json` with the signing key's fingerprint, or the app
  falls back to showing a browser bar.
- Distribution: send friends the APK file. They must allow installs from "unknown sources".
- **Developer verification:** Google now requires apps on certified Android phones to come from
  verified developers, starting September 2026 in Brazil, Indonesia, Singapore and Thailand and
  expanding worldwide after that. Google announced a free "limited distribution" account for
  hobbyists (up to about 20 devices, no ID, no fee) and an "advanced flow" that lets a user
  allow unverified apps after a one-day wait. Either keeps this free for a handful of friends, but
  it's extra setup for every player, and the details were still settling when this was written.
- Gain over option 1: essentially none for players. The app content is the same website.

### 3. Google Play Store: not possible for free

A Play developer account has a one-time registration fee, so it breaks R1. New personal accounts
also have to run a closed test with at least 12 testers opted in for 14 days before publishing.

### 4. A native app (Kotlin, React Native, Capacitor...)

Free tools, but it means building and maintaining a second client, plus the same distribution
problem as option 2. Not worth it for a few friends.

## Recommendation

Option 1, now in place. To install on Android: open https://wordslap9000.vercel.app in Chrome, then
⋮ → *Install app* (or *Add to home screen*). On iPhone: Safari → Share → *Add to Home Screen*.
Revisit option 2 only if something needs real Android features the web can't do.

## Sources

- Chrome install criteria: https://web.dev/articles/install-criteria
- Chrome dropping the service worker requirement: https://developer.chrome.com/blog/update-install-criteria
- Trusted Web Activity quick start (Bubblewrap): https://developer.chrome.com/docs/android/trusted-web-activity/quick-start
- Play testing requirement for new personal accounts: https://support.google.com/googleplay/android-developer/answer/14151465
- Android developer verification: https://support.google.com/android-developer-console/answer/16561738
  and https://android-developers.googleblog.com/2026/03/android-developer-verification.html

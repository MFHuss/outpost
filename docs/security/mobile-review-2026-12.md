# Mobile app security review, December 2026

*Review date: 2026-12-11. Code state: `main` at commit `9f4440c` ("ci(dependabot): leave React and React Native versions to the Expo SDK"). Owner: Fahad (nothing here has been triaged by him yet).*

This closes ticket SOC-APP-16 in [gaps.md](../compliance/gaps.md#soc-app-16-p2-closed-mobile-security-review). It is the companion to the [web and API review](review-2026-12.md), which left `apps/mobile` out, and uses the same severity scale and ticket style. Two small findings are fixed in the same pull request (MOB-1, MOB-4); the rest are tickets SOC-APP-21 to SOC-APP-24 in [gaps.md](../compliance/gaps.md#app-tickets). The two owner decisions it raised were answered on 2026-12-11; see [section 10](#10-owner-decisions-needed) and [open-questions.md](../open-questions.md#from-the-mobile-security-review-2026-12-11).

## 1. Scope, method and limits

**In scope:** everything under `apps/mobile` (Expo SDK 57, Expo Router, `src/app` screens, `src/lib`, `src/components`, `app.config.ts`, `package.json`, `.env.example`), and the parts of `apps/api` the app depends on: the auth guard, `GET /v1/me`, the push token endpoints, the push sender and the notifier, and the community `chatLink` validation in `packages/validation`. The architecture notes are in [docs/architecture/mobile.md](../architecture/mobile.md).

**Method:** static reading of the code, mapped to the OWASP MASVS 2.x control groups (STORAGE, CRYPTO, AUTH, NETWORK, PLATFORM, CODE, RESILIENCE, PRIVACY) and, for the API side, the same ASVS chapters as the December review. For each thing the app checks on the client, the matching API rule was found and read; a check that exists only in the app is a finding. One reviewer, one pass.

**Not done (limits):**
- **Nothing was run on a device, simulator or emulator.** The app has never been built with EAS or run on a phone ([mobile.md](../architecture/mobile.md), "Not done yet"). Every statement about what iOS or Android does with the app at runtime is from reading code and general knowledge, not observation.
- `expo prebuild` was not run, so the generated `AndroidManifest.xml`, `Info.plist`, entitlements and backup rules were not inspected. What Expo's config plugins add to them is **UNVERIFIED**.
- Platform behaviour (Keychain and Keystore, App Transport Security, Android cleartext defaults, app switcher snapshots, custom scheme handling, Expo push security) was **not checked against Apple, Google or Expo documentation**; each such statement below is marked **UNVERIFIED**.
- No dependency scan beyond what CI already runs (Trivy on the lockfile, SOC-APP-02). No binary analysis (MobSF or similar): there is no binary.
- No Cognito user pool, Expo project, Apple or Google account exists, so the sign-in flow, push delivery and universal links have never run end to end.
- `apps/api/src/payments` and any payments screen were out of scope (another session is working there; the app has no payments screens yet).
- The report does not read or reference the private companion repository.

**Severity scale** (the same as the [December review](review-2026-12.md#1-scope-method-and-limits)). *High*: exploitable by an ordinary user or a single misconfiguration, with real privacy, safety or account-takeover impact; fix before any real users. *Medium*: needs a precondition or has limited impact; fix before public launch. *Low*: hardening or small leak. *Info*: observation, no action required.

## 2. Summary

No Critical or High findings. The basics are right: tokens live only in `expo-secure-store` (Keychain and Keystore-backed storage); nothing uses AsyncStorage, a WebView or a persisted query cache; sign-in uses the authorization code flow with PKCE in the system browser session; the refresh is single-flight; sign-out revokes the refresh token, ends the managed login session and unregisters the push token; push taps and post-sign-in redirects accept only in-app paths; and every rule the app shows (age gate, who may invite, roles, blocks, attendee visibility) is enforced again by the API.

The findings cluster in two places:

1. **Session end that isn't a sign-out** (a refused token, a failed refresh, a suspended account): the query cache survived (MOB-1, fixed), a suspended person is stuck on a retry screen with no way to sign out (MOB-2), and the phone can keep receiving the last person's pushes (MOB-3).
2. **Release build guard rails** that exist on the web but not yet on mobile: a release build silently falls back to local auth and accepts a cleartext API URL (MOB-5), the OIDC nonce and under-18 revoke from the web's T13 are missing (MOB-6), permissions and backup rules are not pinned (MOB-10), and raw error objects go to the system log (MOB-11).

| Severity | Count | IDs |
|---|---|---|
| Critical | 0 | |
| High | 0 | |
| Medium | 3 | MOB-1 (fixed), MOB-2, MOB-3 |
| Low | 10 | MOB-4 (fixed), MOB-5 to MOB-13 |
| Info | 5 | MOB-14 to MOB-18 |

IDs: `MOB-` for this review. Paths are relative to the repository root. File and line references are to commit `9f4440c`, before the fixes in this pull request.

## 3. What the app checks and where the API enforces it

| Client behaviour | File | API rule | Result |
|---|---|---|---|
| Age gate: the app sends the date of birth and follows the API's answer (`not_yet` or onward) | `apps/mobile/src/app/onboarding/age.tsx:30-52` | `AuthGuard` refuses `pending_onboarding` users everywhere except onboarding routes (`apps/api/src/auth/auth.guard.ts:71-75`); the API decides the age (ADR 0011) | OK |
| Onboarding redirect from `me.status` | `apps/mobile/src/app/(tabs)/_layout.tsx:77-78` | Same guard | OK |
| Invite panel shown only when allowed; hides itself on 403 | `apps/mobile/src/components/invite-panel.tsx:17`, `src/lib/queries.ts:305` | Host, cohost or going with `guestsCanInvite`, friends only (review section 3.2) | OK |
| Join panel states (sign in, ask, join, full) | `apps/mobile/src/lib/event-state.ts` | Row lock, capacity, block and invite checks in `participation.service.ts` (review section 3.2, API-3) | OK |
| Member roles and join requests shown only to hosts | `apps/mobile/src/app/c/[slug]/members.tsx`, `src/lib/social.ts` | `hostedCommunity`, owner-only role changes (review section 3.2) | OK |
| Event page with `?invite=<token>` | `apps/mobile/src/app/e/[slug].tsx:42-44` | `invite_link` events 404 without the token or a participation (review section 3.2) | OK |
| Private place shown only when the API returns it | `apps/mobile/src/app/e/[slug].tsx:150-178` | `event-view.ts` returns the place only to public, host or going viewers | OK |
| Private interests: view and delete only | `apps/mobile/src/components/privacy-cards.tsx:107`, `src/lib/queries.ts:366-381` | Own data, consent required, reads audit-logged | OK |
| Push token format | `apps/mobile/src/lib/push.ts:54` | zod regex `Expo(nent)?PushToken[...]` (`apps/api/src/identity/account.ts:319`); upsert by token moves it to the caller (`:269-274`); delete scoped to the caller (`:287-288`) | OK |
| Community chat link opened with `Linking.openURL` | `apps/mobile/src/app/c/[slug]/index.tsx:174` | https only, 300 characters at most, on create and update (`packages/validation/src/communities.ts:10-13`, `communities.controller.ts:117, 136`) | OK on the API; no client check (MOB-4, fixed) |
| Create form limited to open and approval events | `apps/mobile/src/lib/create-event.ts` | The API accepts every visibility from any client | OK (a product scope choice, not a security control) |
| Local auth mode (`EXPO_PUBLIC_AUTH_MODE=local`) | `apps/mobile/src/lib/config.ts:10, 37-42` | `/local-auth/token` exists only when `AUTH_MODE=local`, which the API refuses outside `APP_ENV=local` (`apps/api/src/config/env.ts:117-118`) | OK on the API; see MOB-5 |

No client-only security check was found: every rule the app enforces in its UI is enforced again by the API.

## 4. Tokens, session and sign-in (MASVS-AUTH, MASVS-STORAGE)

**Verified good:** the ID token, refresh token and (local mode) email are stored with `expo-secure-store` only (`apps/mobile/src/lib/session.ts:25-29, 70-82`); there is no AsyncStorage dependency in `package.json`. Sign-in uses `AuthRequest` with `usePKCE: true` and the code response type, opened by `promptAsync` in the system browser session (`src/lib/auth.ts:48-56`); the PKCE verifier is sent on exchange (`:61-69`). The refresh is single-flight (`session.ts:140-148`), and keeps a still-valid token through a network blip (`:129-135`). Sign-out unregisters the push token, revokes the refresh token at `/oauth2/revoke`, opens `/logout` with a fixed `logout_uri` and clears the keystore (`auth.ts:84-101`). The redirect URIs are fixed constants (`src/lib/cognito.ts:8-9`), not built from input. `setPendingPath` accepts only same-app paths (`auth.ts:106-108`).

#### MOB-1 (Medium): The query cache survived every session end except sign-out
- **Evidence:** the `QueryClient` lives for the whole app process (`apps/mobile/src/app/_layout.tsx:21-23`, 30-second stale time). Only `signOut` cleared it (`src/lib/auth.ts:99-100`) and the under-18 path (`src/app/onboarding/age.tsx:46-47`). Three other paths call `clearSession()` and leave the cache: a 401 from the API (`src/lib/api.ts:11-16`), a refresh that fails after the token expired (`src/lib/session.ts:129-134`), and the `email_in_use_other_method` conflict (`src/app/(tabs)/_layout.tsx:57-60`).
- **Attack or failure:** on a shared or handed-over phone, person A's session expires or is revoked while the app is open, and person B signs in without the app restarting. TanStack Query shows cached data first and refetches in the background, so B briefly sees A's profile, plans, inbox, friends and, on the settings screen, A's private interests (`usePrivateInterests`, `src/lib/queries.ts:366-369`), which are sensitive data under [ADR 0008](../adr/0008-identity-tags-and-sensitive-data.md). If B's refetch fails, A's data stays on screen. `useMe` also starts from A's cached status, so the onboarding redirect can briefly act on the wrong person (the API still refuses B's requests until B onboards).
- **Fix (done in this pull request):** `onSessionCleared()` in `src/lib/session.ts` runs listeners on every `clearSession()`, and the root layout registers `queryClient.clear()` there. Test: `apps/mobile/src/lib/session.test.ts` (clear on `clearSession`, clear on a failed refresh after expiry, unsubscribe, a throwing listener does not stop the clear). The explicit `qc.clear()` calls in sign-out and the under-18 path stay; they are now redundant but harmless.

#### MOB-2 (Medium): A suspended person gets an endless retry screen and cannot sign out
- **Evidence:** `AuthGuard` answers every request from a suspended user with 403 `account_suspended` (`apps/api/src/auth/auth.guard.ts:76-77`), including `GET /v1/me`. The tabs layout treats any `me` error as a network problem and shows a retry button (`apps/mobile/src/app/(tabs)/_layout.tsx:70-76`). Sign-out lives only in Settings (`src/app/settings.tsx:111`), which is reached through the tabs. Nothing in the app reads `account_suspended` (a grep for it finds nothing in `apps/mobile/src`).
- **Attack or failure:** the person sees a generic error with no explanation and no way out short of deleting the app. They cannot sign out to hand the phone to someone else, and the refresh token stays in the keystore and valid at Cognito. It also shows a state that isn't true (a retryable error), against the "never fake a state" rule.
- **Fix (ticket SOC-APP-21), as decided by Fahad on 2026-12-11 (OQ-14):** when `me` fails with `account_suspended`, show a plain screen that says the account is suspended, with a link to the community guidelines (the web's `/help/guidelines`), a sign-out button that runs the normal `signOut` (unregister push, revoke, clear), and an appeal contact. No specific reason is shown. The appeal contact is the support email, which doesn't exist yet, so until it does the screen shows no address. Treat `account_deleted` (401) as today. Add a unit-tested helper that maps the `me` error to the screen to show.

#### MOB-5 (Low): A release build can fall back to local auth and to a cleartext API URL
- **Evidence:** `authMode` is `local` unless `EXPO_PUBLIC_AUTH_MODE` is exactly `cognito` (`apps/mobile/src/lib/config.ts:10`); a release build in local mode only logs a warning (`:37-42`). `resolveApiUrl` accepts `http://` for any host and defaults to `http://localhost:3001` (`src/lib/api-url.ts:27-40`). Nothing checks that a release build talks to an https API.
- **Attack or failure:** a store or TestFlight build made with a missing or mistyped variable shows the "any email, no code" local sign-in form. The API refuses it outside `APP_ENV=local` (`apps/api/src/config/env.ts:117-118`), so there is no bypass, but people see a sign-in screen that cannot work. If an `http://` API URL reaches a release build, bearer tokens would travel in cleartext wherever the platform allows it. iOS App Transport Security and Android's default for apps targeting API 28 and later both block cleartext unless an exception is configured, and Expo's templates are believed to add such exceptions for development builds only (all **UNVERIFIED**, and the generated native projects were not inspected).
- **Fix (ticket SOC-APP-22):** mirror the web's WEB-5 and WEB-7 fixes: outside `__DEV__`, refuse local mode and any non-https API or web URL (a pure helper next to `resolveApiUrl`, unit-tested, and a clear failure screen rather than a crash). Check the generated `Info.plist` and `AndroidManifest.xml` after the first `expo prebuild` for cleartext exceptions in release.

#### MOB-6 (Low): Sign-in lacks the web's nonce, and the under-18 path does not revoke the refresh token
- **Evidence:** the authorization request sends PKCE and state but no `nonce` (`apps/mobile/src/lib/auth.ts:48-55`), and the ID token from the token endpoint is stored without any check (`:70-75`). The web added a nonce and verifies the token in its callback (WEB-2, fixed 2026-12-11). On the under-18 path the app clears the session without calling `/oauth2/revoke` (`src/app/onboarding/age.tsx:43-48`); the web revokes there (WEB-3, fixed 2026-12-11).
- **Attack or failure:** low today: the token comes straight from Cognito's token endpoint over TLS, the code is bound to the PKCE verifier, and the API verifies every token. The under-18 account is deleted by the API, which queues the Cognito deletion; whether deleting the user also invalidates its refresh tokens is **UNVERIFIED**, so a refresh token may stay usable until that job runs.
- **Fix (ticket SOC-APP-23):** add a random nonce and check the `nonce` claim of the returned ID token (decoding is enough here; the API verifies the signature); call the revoke endpoint before clearing on the under-18 path. `expo-auth-session` is believed to send `state` and verify it by default, and to use S256 for PKCE (**UNVERIFIED** against the Expo docs).

#### MOB-13 (Low): Keychain accessibility is the library default
- **Evidence:** `SecureStore.setItemAsync` is called without `keychainAccessible` (`apps/mobile/src/lib/session.ts:72-80`, `src/lib/push.ts:64`).
- **Attack or failure:** the `expo-secure-store` default is believed to be "when unlocked" without the "this device only" restriction, which lets the Keychain item move to a new iPhone through an encrypted backup or device migration (**UNVERIFIED**). A refresh token that follows the person to a new phone is mostly a convenience, but a token restored onto a device someone else ends up with is not wanted.
- **Fix (ticket SOC-APP-22):** pass `keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY` on every write and read, and accept that people sign in again after a migration. Check on a device that items written with the old setting are still readable or are cleared cleanly, since the option may be part of the Keychain query (**UNVERIFIED**).

## 5. Links and navigation (MASVS-PLATFORM)

**Verified good:** every route can be reached by the `outpost://` scheme (Expo Router maps files to URLs), but the parameters only drive reads: `slug` and `invite` on the event page, `tag` on Explore, `tab` on Plans, `signIn` on Welcome, ids and slugs on community, crew and person screens. No screen performs a mutation on mount from link parameters; joining, saving, blocking and every other change needs a tap. Signed-in screens sit behind `Stack.Protected` (`apps/mobile/src/app/_layout.tsx:70-89`). `auth/callback` only finishes a pending auth session and redirects home (`src/app/auth/callback.tsx`); a crafted `outpost://auth/callback?code=...` with no pending request is not exchanged, because only `promptAsync` exchanges a code and it checks `state` (**UNVERIFIED**, see MOB-6). The pending path after sign-in is built from the event slug and refuses `//` (`src/lib/auth.ts:106-108`). The Android App Links filter is limited to `/e/` (`app.config.ts:35-44`). No WebView is used anywhere; hand-offs to the web (`/create`, manage event) open `expo-web-browser` with no token (`src/app/(tabs)/create.tsx:281`, `src/components/join-panel.tsx:100`).

#### MOB-4 (Low): The community chat link was opened without a scheme check
- **Evidence:** `Linking.openURL(c.chatLink!)` (`apps/mobile/src/app/c/[slug]/index.tsx:174`). The API accepts only `https://` links of up to 300 characters on create and update (`packages/validation/src/communities.ts:10-13`), so today no other scheme can reach the app. The web checks it again (`safeExternalHref`, WEB-9).
- **Attack or failure:** if a row ever held another scheme (an older row, an admin edit, a future import or a validation regression), a community host could make each member's tap open `tel:`, `sms:`, `intent:` or another app's custom scheme, including `outpost://` itself.
- **Fix (done in this pull request):** `safeExternalUrl()` in `apps/mobile/src/lib/safe-url.ts` returns the link only if it is https with no credentials or whitespace; the button is hidden otherwise. Test: `apps/mobile/src/lib/safe-url.test.ts`.

#### MOB-12 (Low): Universal links will claim the whole web domain unless the association file narrows it; the auth redirect uses a custom scheme
- **Evidence:** iOS gets `applinks:<domain>` for the whole domain (`apps/mobile/app.config.ts:30`); which paths open the app is decided by the `apple-app-site-association` file, which does not exist yet ([mobile.md](../architecture/mobile.md#deep-links)). The Cognito redirect is the custom scheme `outpost://auth/callback` (`src/lib/cognito.ts:8`).
- **Attack or failure:** an association file that lists `*` would send the web's own `/auth/callback?code=...` to the app on iPhones with the app installed, breaking web sign-in and handing a web authorization code to the app (which would ignore it). On Android another app can register the `outpost` scheme and receive the redirect; PKCE means a stolen code cannot be exchanged without the verifier, which never leaves the app (**UNVERIFIED** how Custom Tabs resolves the scheme when two apps claim it).
- **Fix (ticket SOC-APP-23):** when the domain exists, write the association file with `/e/*` only, matching the Android filter, and add a test in the web app that pins its contents. Consider a claimed https redirect URI (App Links and universal links) for Cognito once the domain is verified.

## 6. Push notifications (MASVS-PLATFORM, MASVS-PRIVACY)

**Verified good:** the token is sent only to the API with the bearer token (`apps/mobile/src/lib/api.ts:51-81`) and kept in the keystore (`src/lib/push.ts:15, 64`). The API validates its format, moves it to whoever registers it last and caps tokens per person (`apps/api/src/identity/account.ts:269-293, 319`); account deletion removes every token (`:237`); the notifier sends only to active recipients and re-checks blocks (`apps/api/src/worker/notifier.ts:190-191`). The push data carries one field, `path` (`apps/api/src/notifications/push.ts:55-59`). On a tap, the app opens it only when signed in, and `pathFromPushData` accepts only an in-app path that matches a strict pattern, then maps it through an allow-list of routes (`apps/mobile/src/lib/notification-text.ts:76-106`); there is no way for a push to open a web page or another app.

#### MOB-3 (Medium): The phone can keep receiving the last person's notifications after their session ends
- **Evidence:** sign-out calls `unregisterThisDevice()` and continues whatever happens (`apps/mobile/src/lib/auth.ts:86`). `unregisterPushToken` returns `'failed'` instead of throwing when the request fails (`src/lib/api.ts:59-81`), and `unregisterThisDevice` then deletes its local record of the token anyway (`src/lib/push.ts:84-89`), so nothing ever retries. The other session-ending paths (a 401, a failed refresh, MOB-2's suspended state) never try to unregister at all (`src/lib/api.ts:13`, `src/lib/session.ts:133`). The API stops a token only when someone else registers it, the owner deletes it, the account is deleted, or Expo reports `DeviceNotRegistered` (`apps/api/src/notifications/push.ts:77-80`).
- **Attack or failure:** person A signs out with no signal (or their session lapses), hands the phone on or sells it, and A's notifications keep arriving on its lock screen: names of people who saved A, event titles, reminders. Tapping them does nothing while signed out, but the banner text is already shown (see MOB-7 for what it contains).
- **Fix (ticket SOC-APP-21):** keep the stored token when the DELETE fails, and show that sign-out could not stop notifications with a retry option; on every session end, also stop the device side (for example `Notifications.unregisterForNotificationsAsync()`, so Expo answers `DeviceNotRegistered` and the worker deletes the row; **UNVERIFIED** that this is what Expo returns afterwards), and register again on the next sign-in, which `registerIfPermitted` already does. Unit-test the decision logic as a pure helper.

#### MOB-7 (Low, decided 2026-12-11): Lock screen banners show event titles and names, including sensitive events
- **Evidence:** the push title is the event title or a sentence built from it, and the body names people (`apps/api/src/worker/notifier.ts:202-207, 393-397`). Event tags can be in a sensitive category, for which attendance is quiet by default (`participation.service.ts:63-74`, [ADR 0008](../adr/0008-identity-tags-and-sensitive-data.md)). Foreground banners are on (`apps/mobile/src/lib/push.ts:17-24`).
- **Attack or failure:** anyone who can see the phone's lock screen reads "Reminder: <faith group event> tomorrow" or "Sam saved you". The same text also passes through Expo's push service and Apple or Google (listed in the vendor register). The private-place address is never in a push.
- **Fix (ticket SOC-APP-24), as decided by Fahad on 2026-12-11 (OQ-15):** pushes about an event with a sensitive-category tag carry generic text with no event title and no person's name (for example "An event you're going to has changed"); the details stay in the app, where the inbox row and the tapped path still open the event. Every other push keeps its full text. A setting for generic previews on every push comes later and is not part of this ticket. iOS and Android also let people hide previews themselves (**UNVERIFIED** defaults per platform version).

#### MOB-9 (Low): Pushes can be sent without an Expo access token
- **Evidence:** `EXPO_ACCESS_TOKEN` is optional (`apps/api/src/config/env.ts:58`) and the sender adds the header only if it is set (`apps/api/src/notifications/push.ts:51`).
- **Attack or failure:** unless the Expo project turns on its "enhanced push security" setting, which requires that token, anyone who obtains a person's Expo push token can send that phone arbitrary notification text through Expo's public endpoint (**UNVERIFIED** setting name and behaviour). Tokens are never returned by the API, so obtaining one needs a log leak or device access; a forged push could still only open an allow-listed in-app path.
- **Fix (ticket SOC-APP-24):** require `EXPO_ACCESS_TOKEN` when `APP_ENV` is staging or prod (store it in Secrets Manager like the other secrets) and turn on the Expo setting when the project is created; add a config test.

## 7. Data on the device and in logs (MASVS-STORAGE, MASVS-PRIVACY)

**Verified good:** the only things written to disk by the app are the three session keys and the push token, all in `expo-secure-store`. The query cache is in memory only (no persister). There is no clipboard use. Share links contain the event's invite token only when the viewer has it, which is how invite links are meant to travel (`src/lib/event-state.ts:106`).

#### MOB-8 (Low): Sensitive screens appear in the app switcher and in screenshots
- **Evidence:** nothing in the app hides content when it moves to the background or blocks screen capture (no `expo-screen-capture` or equivalent in `package.json`). Settings shows private interests (`apps/mobile/src/components/privacy-cards.tsx:107`); event pages can show a private place's address to people who are going (`src/app/e/[slug].tsx:156-160`).
- **Attack or failure:** iOS and Android keep a snapshot of the last screen for the app switcher (**UNVERIFIED** retention), so someone handed the unlocked phone sees private interests in the switcher without opening the app. Screenshots and screen recording of those screens are allowed.
- **Fix (ticket SOC-APP-24):** on the private interests card, cover the screen when the app is backgrounded and block capture on Android (`FLAG_SECURE`) while it is shown; do not block capture on event pages, where people screenshot addresses on purpose. Library choice and its iOS behaviour **UNVERIFIED**.

#### MOB-11 (Low): Raw error objects go to the system log in release builds
- **Evidence:** `console.warn(..., e)` with the whole error in `apps/mobile/src/lib/session.ts:64, 130`, `src/lib/auth.ts:29, 78, 92`, `src/lib/calendar.ts:28`, and push reasons in `src/lib/push.ts:57, 92`. No log stripping is configured for release.
- **Attack or failure:** none of these lines writes a token, an email or an address today, but an `expo-auth-session` error may carry the response's error parameters, and a future error object could hold a request. React Native release builds still send `console` output to the system log (logcat, the iOS unified log), which other tools on a connected computer can read (**UNVERIFIED** per platform version).
- **Fix (ticket SOC-APP-22):** a tiny logger that, outside `__DEV__`, logs a fixed message and an error code only; a lint rule against bare `console` in `src`; a unit test that the release path drops the error object.

#### MOB-16 (Info): "Add to calendar" copies the place and the share link into the phone's calendar
- `apps/mobile/src/lib/calendar.ts:15-25` puts the address (when the API returned it) and the share URL (with the invite token, when the viewer has one) into the system's new-event form. The person sees and saves the form themselves, and the email `.ics` does the same, but the calendar may sync to iCloud or Google and be shared with others. No change proposed; mention it in the privacy notice (SOC-APP-19). The fallback opens the API's `.ics` URL without the invite token, so it fails for invite-link events (`:29-31`); a functional bug only.

## 8. Network, Expo config and dependencies (MASVS-NETWORK, MASVS-CODE)

#### MOB-10 (Low): Permissions and backup rules are left to plugin defaults
- **Evidence:** `app.config.ts:46-66` lists the plugins but sets no `android.permissions` allow-list or `android.blockedPermissions`, and nothing about `allowBackup`. The `expo-calendar` plugin is configured with a calendar usage string; the app only opens the system's new-event form (`src/lib/calendar.ts:17`).
- **Attack or failure:** Expo adds a default set of Android permissions when none is given, and the calendar plugin may add reminders permissions too (both **UNVERIFIED**), so the store listing could ask for more than the app uses. `expo-secure-store`'s plugin is believed to add backup rules that exclude its storage on Android (**UNVERIFIED**); if it does not, tokens could be restored onto another device from a backup, where they would fail to decrypt or, worse, be readable.
- **Fix (ticket SOC-APP-22):** after the first `expo prebuild`, list the merged permissions and set an explicit `android.permissions` list (internet, notifications, coarse and fine location, nothing else unless needed); check whether the system calendar form needs any calendar permission at all and drop the plugin's request if not; confirm the backup rules exclude secure storage and record the result in [mobile.md](../architecture/mobile.md).

#### MOB-14 (Info, decided 2026-12-11): No certificate pinning
- The app uses the platform's TLS validation through `fetch` and `expo-auth-session`. The API sits behind an ALB with ACM certificates and Cognito's managed domain, both rotated by AWS; pinning either would risk locking every installed app out after a rotation. Fahad confirmed on 2026-12-11 (OQ-15) that the app does not pin; the decision is recorded in [mobile.md](../architecture/mobile.md#network-and-certificate-pinning). The https-only check for release builds (MOB-5) still applies.

#### MOB-15 (Info): No over-the-air updates and no EAS configuration yet
- `expo-updates` is not a dependency and there is no `eas.json`, so there is no OTA channel to sign and no EAS secret to protect. When EAS Update is added, turn on update code signing (**UNVERIFIED** plan requirements) and keep every secret out of `EXPO_PUBLIC_*` (the `.env.example` already says so). `EXPO_PUBLIC_*` values today are URLs, the auth mode and the public Cognito client ID, none of them secret (`apps/mobile/.env.example`, `src/lib/config.ts`).

#### MOB-17 (Info): Dependencies with native code
- Expo SDK 57 first-party modules (`expo-auth-session`, `expo-secure-store`, `expo-notifications`, `expo-location`, `expo-calendar`, `expo-web-browser`, `expo-crypto`, `expo-device`, `expo-font`, `expo-haptics`, `expo-linking`, `expo-router`, `expo-splash-screen`, `expo-status-bar`, `expo-constants`), React Native 0.86.3, `react-native-reanimated`, `react-native-worklets`, `react-native-gesture-handler`, `react-native-screens`, `react-native-safe-area-context`, `react-native-svg` and `@react-native-community/datetimepicker`. All are mainstream; the versions follow the Expo SDK, and Dependabot leaves React and React Native to it (#37). The lockfile is scanned by Trivy in CI (SOC-APP-02). No native library outside this list, and no analytics or crash-reporting SDK that would send data to a third party.

#### MOB-18 (Info): Push token calls bypass the typed client
- `registerPushToken` and `unregisterPushToken` use plain `fetch` and treat a 404 as "not deployed yet" (`apps/mobile/src/lib/api.ts:47-81`). Both endpoints exist now. Moving them to the typed client would also route them through the 401 handling; do it with SOC-APP-21.

## 9. Prioritised fix list

Each ticket is sized for one session (S under half a day, M about a day). Tickets live in [gaps.md](../compliance/gaps.md#app-tickets); each should add a test that fails before the fix.

| Ticket | Fixes | Work | Size |
|---|---|---|---|
| **MOB-1 and MOB-4** (done in this pull request) | MOB-1, MOB-4 | Clear the query cache on every session end; https-only check on the chat link | S |
| **SOC-APP-21** (P1) Session end on shared phones | MOB-2, MOB-3, MOB-18 | Suspended screen per OQ-14 (no reason, guidelines link, sign-out, appeal contact once the support email exists); push unregister that retries and stops the device side on every session end; push token calls on the typed client | M |
| **SOC-APP-22** (P1) Release build guard rails | MOB-5, MOB-10, MOB-11, MOB-13 | https and cognito only outside `__DEV__`; permissions allow-list and backup check after prebuild; release logger; Keychain accessibility | M |
| **SOC-APP-23** (P2) Sign-in parity with the web | MOB-6, MOB-12 | Nonce; revoke on the under-18 path; association file limited to `/e/*`; consider a claimed https redirect | S |
| **SOC-APP-24** (P2) What shows outside the app | MOB-7, MOB-8, MOB-9 | Generic push text for events with a sensitive-category tag (OQ-15), full text for the rest; app switcher cover and capture block on private interests; Expo access token required in staging and prod | M |

## 10. Owner decisions needed

Both were answered by Fahad on 2026-12-11 and are ticked in [open-questions.md](../open-questions.md#from-the-mobile-security-review-2026-12-11).

- **OQ-14 (decided):** a suspended person sees a plain screen saying the account is suspended, a link to the community guidelines, a sign-out button and an appeal contact. No specific reason is shown. The appeal contact is the support email, still an open question, so until it exists the screen shows no address. (MOB-2, SOC-APP-21)
- **OQ-15 (decided):** pushes for events with a sensitive-category tag show generic text on the lock screen; everything else shows full text. A user setting for generic previews everywhere comes later. The app does not pin certificates. (MOB-7, MOB-14, SOC-APP-24)

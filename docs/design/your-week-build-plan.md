# "Your week": build plan

*Written 2026-12-22. Status: **finished 2026-12-23**, with the clean-up (X1). What was left out is [under X1](#x1-clean-up). The decision is [ADR 0062](../adr/0062-your-week-and-plain-look.md), chosen by Fahad on 2026-12-22.*

This page is now the record of the build. Below, "until X1" means gone, and `board.tsx` is `surfaces.tsx`.

This cuts the redesign into pull requests an engineer can take as written. Every one leaves `main` working: there is no flag and no long branch. The first pull request changes the tokens and the shared pieces **in place, keeping their names**, so the 50 or so files that use `rounded-hand`, `shadow-card`, `pinning()`, `Paper` or `font-heading` pick up the new look without being edited. Screens are then rebuilt one at a time.

## Contents

- [Order, sizes and what can run together](#order-sizes-and-what-can-run-together)
- [The cut line](#the-cut-line)
- [Rules for every pull request](#rules-for-every-pull-request)
- [Tokens](#tokens)
- [Shared pieces](#shared-pieces)
- [The pull requests](#the-pull-requests): [W1](#w1-tokens-type-and-shared-pieces-web) · [A1](#a1-api-and-database) · [W2](#w2-header-and-tabs-web) · [W3](#w3-plan-card-week-strip-and-week-maths-web) · [W4](#w4-home-your-week-web) · [W5](#w5-event-page-web) · [W6](#w6-after-joining-web) · [W7](#w7-make-a-plan-web) · [W8](#w8-explore-plans-and-people-web) · [W9](#w9-the-other-web-screens) · [M1 to M4](#m1-to-m4-the-expo-app) · [X1](#x1-clean-up)
- [Decisions the screens depend on](#decisions-the-screens-depend-on)
- [States every screen covers](#states-every-screen-covers)
- [Accessibility that must survive](#accessibility-that-must-survive)

## Order, sizes and what can run together

Sizes count hand-written lines changed, without generated files and snapshots: **S** under 200, **M** 200 to 600, **L** 600 to 1,200.

| # | Pull request | Size | Needs | Can run beside |
|---|---|---|---|---|
| W1 | Tokens, type and shared pieces (web) | L | nothing | A1 |
| A1 | API and database: three text fields, Home picks, one migration | L | nothing | W1, W2, W3 |
| W2 | Header and tabs (web) | M | W1 | A1, W3 |
| W3 | Plan card, week strip and week maths (web) | M | W1 | A1, W2 |
| W4 | Home, "Your week" (web) | L | W2, W3, A1 | W5, W7 |
| W5 | Event page (web) | L | W2, W3, A1, and open PRs #141 and #143 merged | W4 |
| W6 | After joining, and "I'm in too" on Home (web) | M | W4, W5 | W7, W8 |
| W7 | Make a plan (web) | M | W3, W5, A1 | W4, W6, W8 |
| W8 | Explore, Plans and People (web) | M | W2, W3 | W4 to W7 |
| W9 | The other web screens | M | W1 | anything but W2 |
| M1 | Look and shared pieces (Expo) | M | W1, and open PR #140 merged | any web PR |
| M2 | Home (Expo) | M | M1, A1 | M3, M4 |
| M3 | Event page and after joining (Expo) | L | M1, A1 | M2, M4 |
| M4 | Make a plan, Explore and Plans (Expo) | M | M1, A1 | M2, M3 |
| X1 | Clean up: remove the names kept for the change-over | S | everything above | nothing |

**Who owns which files.** Two pull requests that can run together never edit the same file, with one exception handled by a rule: the strings file.

| Files | Owner |
|---|---|
| `packages/design-tokens/**`, `apps/web/src/app/globals.css`, `apps/web/src/app/fonts.ts`, `components/board.tsx`, `pinning.tsx`, `button-styles.ts`, `chip-styles.ts`, `spots-bar.tsx`, `apps/mobile/app.config.ts` (two colour constants) | W1 |
| `apps/api/**`, `packages/validation/src/events.ts`, `packages/api-client/**`, `docs/architecture/data-model.md` | A1 |
| `components/app-shell.tsx`, `nav.tsx`, `sign-in-button.tsx`, `wordmark.tsx`, and the header's selectors wherever they are in `apps/web/e2e/**` (W2 merges before any screen pull request starts on a spec) | W2 |
| `components/event-card.tsx`, `event-summary-card.tsx`, `person-chip.tsx`, new `week-strip.tsx`, new `packages/validation/src/week.ts` (and its one export line in `index.ts`) | W3 |
| `app/(app)/home/**` | W4, then W6 for the button |
| `app/(app)/e/[slug]/page.tsx`, `join-panel.tsx`, `paid-panel.tsx`, `price-lines.tsx`, `social.tsx`, `opengraph-image.tsx`, `app/(app)/e/actions.ts`, new files beside them | W5, then W6 |
| `apps/web/e2e/*.spec.ts` | the pull request whose screen the spec covers. Accessibility checks for a new screen go in a **new** file, `e2e/a11y-<screen>.spec.ts`, never in the shared `a11y.spec.ts` |
| `app/(app)/create/**`, `app/(app)/e/[slug]/edit/**` | W7 |
| `app/(app)/explore/**`, `plans/**`, `you/people/**`, `you/crews/**`, `c/**` | W8 |
| everything else under `apps/web/src/app` | W9 |
| `apps/mobile/**` (but the two constants above) | M1 to M4, split below |

## The cut line

The owner sets up the accounts from Friday 2026-12-25. What must be merged by **Thursday 2026-12-24, evening**:

- **Must:** W1, A1, W2, W3, W4, W5, W6. After these the web has the new look everywhere, the new Home, the new event page and the moment after joining.
- **Should, and safe to slip:** W7. Until it merges, the create form is the old form in the new colours, and it works. Hosts cannot yet write the three new texts, and every screen that shows them leaves the space out when they are empty.
- **Can follow:** W8, W9, M1 to M4, X1. Explore, Plans and the rest already carry the new look from W1 and W3. The Expo app has no store build, so nobody sees it between W1 and M1.

If Thursday runs short, stop at a merged pull request. Never merge half of one, and never start W5 if it cannot finish: the event page is the page people land on from a shared link.

**Suggested order.** Tuesday night: W1 and A1. Wednesday: W2 and W3 together, then W4 and W5 together. Thursday: W6 and W7 together, W8 if there is time. From Friday: W9, M1 to M4, X1.

## Rules for every pull request

1. **Strings.** All copy goes in `packages/i18n/locales/en.json`. Each pull request adds its keys as **one new top-level section** with the name given below, placed after the section named there. Do not reorder, reformat or delete existing keys: unused ones are removed in X1. This keeps parallel pull requests from conflicting in the one shared file.
2. **Roles only.** No hex colour and no raw scale in a component. If a pairing is new, add its line to `packages/design-tokens/test/contrast.test.mjs`.
3. **Never show what is not known.** If a value is missing, leave its line out. Do not invent a default sentence. The list is in [ADR 0062, section 5](../adr/0062-your-week-and-plain-look.md).
4. **Copy rules.** No em dashes, none of the banned words, sentence case, real Calgary content in stories and tests. `pnpm check:copy` and Vale run in CI.
5. **Checks before asking for review:** `pnpm format:check`, lint, typecheck, unit tests, `pnpm check:copy`, the token tests if tokens changed, Storybook builds, and for a screen the Playwright specs that touch it, including `e2e/a11y.spec.ts`. A1 also runs the OpenAPI check and the database end-to-end tests.
6. **Screenshots in the pull request:** 320 px, 390 px and 1440 px, light and dark, for each screen touched.
7. **Do not edit accepted ADRs.** If something here turns out wrong, say so in the pull request and fix this file.

## Tokens

W1 sets these. Names in the last column are the constants in the mockup's generator, for anyone comparing.

### Colour roles

| Role | Light | Dark | Used for | Mockup |
|---|---|---|---|---|
| `canvas` | `#F4EADA` | `#151C17` | page | BG |
| `surface` | `#FFFDF6` | `#1F2822` | cards, the selected radio | CARD |
| `surface-raised` (new) | `#FFFFFF` | `#26302A` | header, inputs, secondary buttons, commit bar | white |
| `surface-muted` | `#EFE9DC` | `#2B352E` | round header buttons, quiet slips | `#EFE9DC` |
| `border` | `#E0D4BE` | `#36423A` | card edges, rules, the day rail | LINE |
| `border-strong` | `#857F6F` | `#7D8A80` | inputs, radios, checkboxes, secondary buttons | see note |
| `text` | `#1E2B22` | `#F1ECE0` | text | INK |
| `text-muted` | `#556057` | `#B9C2B8` | secondary text, tabs not chosen | SUB |
| `accent` | `#2E6B3C` | `#8FD19E` | primary button, "you're in" dot | GREEN |
| `accent-pressed` | `#1F4E2B` | `#A8DDB3` | green text, pressed button | TAGTXT |
| `accent-surface` | `#E1EBDF` | `#22392A` | tags, hint panels, the "You're in" chip | TINT |
| `on-accent` | `#FFFFFF` | `#16261A` | text on the primary button | white |
| `signal` (new) | `#A8420F` | `#F0A070` | times, today, deadlines, the chosen tab (text) | ORANGE |
| `signal-line` (new) | `#D9622B` | `#E0763F` | tab underline, strip marks, timeline dots (not text) | OLINE |
| `signal-surface` (new) | `#F0D3BA` | `#4A2E1C` | the no-photo block, the clock icon, initials avatars | PEACH |
| `on-signal-surface` (new) | `#8A3608` | `#F6C9A8` | icon and small text on `signal-surface` | RUST |
| `note` | `#FFF0A8` | `#4A4120` | the note | NOTE |
| `on-note` (new) | `#2B2620` | `#F5EEE1` | text on the note | `#2B2620` |
| `on-note-muted` (new) | `#6B4E12` | `#E3D08F` | the name under a note | `#6B4E12` |
| `inverse`, `on-inverse` | `#1E2B22`, `#FFFDF6` | `#F1ECE0`, `#151C17` | kept; no new use | |
| `brand` | `#B83A2A` | `#E0705E` | the logo's red, map pins | |
| `success`, `success-surface`, `info`, `danger`, `danger-surface`, `text-disabled` | unchanged | unchanged | as today; `info` stays the focus ring | |
| `pin`, `tape`, `highlight`, `on-highlight` | unchanged | unchanged | kept until X1 so the app and old classes build | |

Every value above was checked with the formula in `contrast.test.mjs` on 2026-12-22: text pairs are 4.5:1 or better and non-text pairs 3:1 or better on `canvas`, `surface` and `surface-raised`, in both themes. The tightest are `signal-line` on `canvas` (3.08:1, light) and `signal` on `canvas` (5.11:1, light).

**Note on `border-strong`.** The mockup draws inputs with `#B9B2A3`, which is 2.11:1 on white. Use `border-strong` for every control edge.

New pairs to add to the contrast test (each on `canvas`, `surface` and `surface-raised` unless it names its own background): `text`, `text-muted`, `accent-pressed`, `signal`, `danger`, `info` as text; `signal-line`, `border-strong`, `accent` as non-text; `text` and `text-muted` on `accent-surface`; `text` on `signal-surface`; `on-signal-surface` on `signal-surface`; `on-note` and `on-note-muted` on `note`. Remove the pairs that name `note` with `text`, `text-muted` and `accent-pressed`: nothing puts those on a note any more.

### Type

| Token | Value | Was | Used for |
|---|---|---|---|
| `font.heading` | the same stack as `font.body` | Shantell Sans | kept as a name until X1 |
| `text.xs` | 0.75rem (12) | same | weekday labels in the strip and rail |
| `text.caption` (new) | 0.8125rem (13) | | tags, reasons, help under a field |
| `text.sm` | 0.875rem (14) | same | meta lines, the "when" line |
| `text.base` | 1rem (16) | same | body, inputs |
| `text.lg` | 1.1875rem (19) | 18 | h3: plan titles, the strip's day number |
| `text.xl` | 1.375rem (22) | same | h2 |
| `text.2xl` | 1.9375rem (31) | 28 | h1 on a phone |
| `text.3xl` | 2.5rem (40) | 36 | h1 from 768 px, the time on a no-photo block |
| `text.4xl` | 3rem | same | not used |

Headings: weight 700, letter spacing -0.015em, line height 1.1 for h1 and 1.2 for h2 and h3, `text-wrap: balance`. Body: 16 px on 1.5. The "when" line: `text-sm font-bold text-signal`.

### Shape, shadow, motion

| Token | Value | Was |
|---|---|---|
| `radius.md` | 12px | 10px. Inputs, thumbnails, strip days |
| `radius.lg` | 16px | same. Cards, photos |
| `radius.hand` | `16px 16px 16px 16px` | uneven. Kept until X1 |
| `rotate.card-1` to `card-4` | `0deg` | tilts. Kept until X1 |
| `rotate.note` (new) | `-1.4deg` | |
| `shadow.card` | `0 1px 2px 0 #3C280A1A` | flat 2px offset |
| `shadow.note` (new) | `0 8px 12px -8px #3C280A59` | |
| `shadow.raised` | `0 10px 30px -18px #3C280A59` | `0 8px 24px` |
| dark `shadow.*` | the same shapes in `#00000066` (card) and `#00000080` | |
| `motion.duration.tear` | kept until X1 | |

Spacing, `size.tap-target` (44px), `radius.sm`, `radius.xl`, `radius.pill` and the map tokens do not change.

## Shared pieces

Built in W1 (first five) and W3 (the rest). Each has Storybook stories in light and dark.

| Piece | Where | What it is |
|---|---|---|
| `Paper` | `board.tsx` | A card: `rounded-lg border border-border bg-surface`, no shadow. Tone `note` becomes a hint panel (`bg-accent-surface`, no border); tone `slip` is `bg-surface-muted`. Same props as today. |
| `PageTitle`, `SectionHeading` | `board.tsx` | Kicker `text-sm font-semibold text-text-muted`; h1 `text-2xl md:text-3xl`; h2 `text-xl`. No highlighter stroke, no dashed rule. |
| `Note` (new) | `board.tsx` | The yellow note: `bg-note text-on-note shadow-note`, rotated by `rotate.note`, 15 px text, `max-w-[236px]`, the writer's name under it in `text-caption font-bold text-on-note-muted`. Props: `children`, `by`. Only for words a person wrote. At most two on a screen. |
| `Polaroid`, `EmptyNote` | `board.tsx` | A plain photo with `rounded-lg`; a plain muted sentence. Same props. |
| buttons, chips, tags | `button-styles.ts`, `chip-styles.ts` | Pills. `primary`: `bg-accent text-on-accent`. `secondary`: `border-[1.5px] border-border-strong bg-surface-raised text-text`. New tone `line`: `border-[1.5px] border-accent bg-surface text-accent-pressed` ("I'm in too", "Count me in" on a card). `quiet`: bold underlined `text-accent-pressed`. Sizes `md` 44 px and `lg` 52 px. No shadow, no press shift. Filter chips are 44 px high (they are 40 today); the chosen one is `border-accent bg-accent-surface text-accent-pressed`. `tagStyles`: 28 px pill, `bg-accent-surface text-accent-pressed text-caption font-semibold`. The focus classes do not change. |
| `SpotsBar` | `spots-bar.tsx` | A sentence and a plain 6 px meter with a mark at the minimum. No tabs, no tear. `TearOffProvider` and `useTearOff` stay as exports that do nothing until X1. The `role="meter"` and its label stay. |
| `EventCard` | `event-card.tsx` | The plan card, three variants: `photo` (default), `row`, `column`. Details in W3. |
| `WeekStrip` (new) | `week-strip.tsx` | Seven days as an ordered list of links. Details in W3. |
| `week.ts` (new) | `packages/validation/src` | Pure functions that turn Home's data into days, shared by the web and the Expo app. Details in W3. |

## The pull requests

### W1. Tokens, type and shared pieces (web)

**Scope.** The new values and roles in [Tokens](#tokens); the first five rows of [Shared pieces](#shared-pieces), plus buttons, chips and `SpotsBar`; `globals.css` without the speckle and without the `tear-off` and `settle` keyframes, with headings pointing at the body face; `fonts.ts` without Shantell Sans; `pinning()` returning no tilt and `Fastener` rendering nothing. After this every web screen is flat, sand and green, with its old layout.

**Files.** `packages/design-tokens/tokens/{color,type,space}.json`, `test/contrast.test.mjs`, `tokens.d.ts` if it lists roles; `apps/web/src/app/{globals.css,fonts.ts}`; `apps/web/src/components/{board,pinning,spots-bar}.tsx`, `{button-styles,chip-styles}.ts` and their stories and tests; `apps/mobile/app.config.ts` (`CANVAS` becomes `#f4eada`; `theme.test.ts` checks it).

**Do not** rename or remove any role, class or export. The Expo app reads `role.pin`, `role.tape`, `radius.hand` and `rotate.card-*` and throws on a missing token.

**States.** Stories for `Paper` (three tones), `Note` (short, 80 characters, Arabic text), buttons (four tones, two sizes, disabled, focused), chips (on, off, focused), `SpotsBar` (empty, short of the minimum, at the minimum, full, closed), each in light and dark.

**Copy.** None.

**Tests.** Contrast test with the new pairs; "dark defines every light role"; `focus-ring.test.ts` unchanged and green; `spots-bar.test.tsx` updated for the plain meter; the mobile `theme.test.ts`; `e2e/a11y.spec.ts` green on every page it visits.

**Check by eye.** Home, Explore, an event page (free and paid), Create, Plans and Settings at 320 px and 1440 px, light and dark: nothing overlaps, nothing is tilted, no heading is in the old face.

### A1. API and database

**Scope.** One migration and everything in the API that the screens need.

1. **Migration `20261223090000_event_notes`:** `events.host_note VARCHAR(80)`, `events.arrival_note VARCHAR(280)`, `events.day_plan VARCHAR(400)`, all nullable, no default, no index. Additive, so no restore point is needed and the code can be rolled back without touching the schema.
2. **Validation** (`packages/validation/src/events.ts`, using `text()`, `singleLine` and `containsLink` from `text.ts`): `hostNote` one line, trimmed, at most 80; `arrivalNote` trimmed, line breaks folded to spaces, at most 280; `dayPlan` split on line breaks, each line trimmed, empty lines dropped, at most 6 lines of at most 60 characters, stored joined by `\n`. An empty value is stored as null. A link in any of them is refused. Error keys: `errors.event.hostNoteLong`, `errors.event.arrivalNoteLong`, `errors.event.dayPlanLong`, `errors.event.noLinks`.
3. **Input:** `EventInputDto`, `EventUpdateDto` and `SeriesUpdateDto` take `hostNote`, `arrivalNote` and `dayPlan` (string or null). None is a locked field, and changing one does not send "time or place changed". A series keeps them in its template and copies them to each date.
4. **Output:** `EventSummaryDto.hostNote` (string or null). `EventDetailDto.dayPlan` (array of strings, empty when none) and `EventDetailDto.arrivalNote` (string or null).
5. **Who gets `arrivalNote`:** the host and co-hosts; a viewer for whom `place` is returned, which is `canSeeLocation` and, for a private place, `canSeeAddress` (`event-view.ts`); staff with the moderation role, on a reported or removed event only, each read audited. Everyone else gets null. An edit that replaces a private place, with a venue or another address, or shows a hidden place to everyone, clears a note the request does not send, so an older app cannot make it public. A form that sends every field sends the note too: W7 and M4 ask the host to check it when the place changes. It is never in a summary, the Open Graph image, page metadata, the calendar file, an email or a push message.
6. **Home** (`apps/api/src/home/home.ts`): `yours` returns up to 30 plans starting within 30 days, plus any in progress, where it returned 5. It includes co-hosted events and places on a waitlist, which the feed then leaves out. New `picks`: an array of `{ event: EventSummaryDto, reason: 'for_you' | 'popular' }`, at most three. It is filled only when `newHere` is true and `yours` is empty, so someone whose only plan is past the 30 days gets picks too: take `forYou(user)` then `popular(user)`, keep events with `visibility` `open`, starting within seven Calgary days, with `spots.open` above 0, leave out any the person left or was turned down from, drop duplicates, take three. Otherwise it is an empty array.
7. **Life cycle of the three texts:**

| When | `host_note` | `arrival_note` | `day_plan` |
|---|---|---|---|
| Host cancels the event | kept | cleared, with the private place | kept |
| A paid event misses its go/no-go | kept | cleared, with the private place | kept |
| Host is suspended and the event is cancelled | kept | cleared | kept |
| Staff remove the event ([ADR 0056](../adr/0056-removing-a-reported-event.md)) | kept, hidden with the event | kept, staff only | kept, hidden with the event |
| Staff restore it | shown again | shown again by the rule in 5 | shown again |
| Host deletes their account | cleared on every event they hosted, past ones included | cleared on every event they hosted | kept, with the description |
| Data export of the host | included | included | included |
| A report on the event | covered: the report is about the event and all its text. No new report target. | | |

**Files.** `apps/api/prisma/schema.prisma` and the migration; `apps/api/src/events/{dto,event-view,events.service,series-materializer}.ts`; `apps/api/src/home/home.ts`; `apps/api/src/identity/account.ts`; `apps/api/src/moderation/moderation.service.ts` (the two cancel paths); `apps/api/src/data-rights/{export-content,export-coverage}.ts`; `packages/validation/src/events.ts`; `packages/api-client/{openapi.json,src/schema.ts}` (generated); `docs/architecture/data-model.md`; the four `errors.event.*` keys in `en.json` (the one edit to an existing section this plan allows).

**Tests.** Validation unit tests (limits, bidi characters stripped, links refused, six-line limit). Database end-to-end: the privacy table of [ADR 0023](../adr/0023-private-places.md) extended with `arrivalNote` (absent for signed out, stranger, pending, declined and blocked viewers on a private place and on an `after_approval` venue; present for the host and people going; present for everyone on a public venue); absent from every list response; cleared on cancel, suspension and account deletion; kept on removal and visible to staff; `picks` filled for a new person, empty after following a community, after joining, and after hosting; `yours` returns more than five. Export coverage test. OpenAPI document check.

**Size.** L. One engineer who knows the events module. This is the only pull request in the plan that touches `apps/api/prisma`.

### W2. Header and tabs (web)

**Scope.** `AppShell` and `nav.tsx` become a top header. The sidebar and the bottom tab bar go.

- **Phone (under 768 px).** A sticky header on `bg-surface-raised` with a 1 px `border-border` under it. Row one, 52 px: the wordmark, then three round 44 px buttons: notifications (`bg-surface-muted`, the unread count as today), make a plan (`bg-accent text-on-accent`, a plus, links to `/create`), and the person's avatar (links to `/you`). Row two: four tabs of equal width, 48 px high, icon only at 26 px with `aria-label` and `title`: Home, Explore, Plans, People. The current tab is `text-signal` with a 3 px `border-signal-line` under it; the others are `text-text-muted`.
- **Wide (768 px and up).** One row, 68 px: wordmark; from 1024 px a search field (a `GET` form to `/explore` with `q`, up to 280 px, `bg-surface-muted`, pill); the four tabs with icon and label; notifications; "Make a plan"; the avatar. "Make a plan" is the plus in a circle up to 1152 px and a button with words from there: at 768 px the words don't fit beside the tabs, and at 1024 px they don't fit beside the search field.
- **Signed out.** The wordmark and "Sign in" only, as today, in the new colours. The wordmark links to the landing page, and to Home when signed in.
- **Large text.** The steps follow the header's own width in rem (a container query), so at twice the text size a wide window gets the phone layout. In a window under 480 px high the phone header keeps only the tabs row in view.
- **What it covers.** The page's scroll padding in `globals.css` keeps anchors and focused fields below the header. Do not add `scroll-mt-*` for it.
- **People** links to `/you/people` and is current for `/you/people`, `/you/crews` and `/c`. The avatar gets a 2 px `signal-line` ring on the other `/you` pages.
- **Page width.** `main` keeps `max-w-3xl` and gains `has-[[data-page=wide]]:max-w-[90rem]`, so a page opts in to the wide layout with `data-page="wide"` on its root. Only Home, the event page and (since W8) Explore do.
- The skip link stays first. The footer stays, without the padding that cleared the bottom bar, and links to Communities, which has no tab of its own.

**Why the mockup's search button is not on the phone header.** The mockup has search, plus and avatar, and no notifications. Go/no-go results arrive as notifications, so that button stays. Four 44 px buttons and the wordmark do not fit in 320 px. Search is the first field on Explore, one tab away.

**Files.** `components/{app-shell,nav,sign-in-button,wordmark}.tsx`; header selectors in `apps/web/e2e/**` ("Create" becomes "Make a plan", "You" becomes "Your profile").

**States.** Signed in with and without unread notifications, with and without an avatar photo (initials on `signal-surface`); signed out; a suspended or half-set-up account (whatever `AppShell` does today); 320 px (row one adds up to 292 px); dark.

**Copy.** New section `shell`, after `nav`.

| Key | English |
|---|---|
| `shell.makePlan` | Make a plan |
| `shell.yourProfile` | Your profile |
| `shell.people` | People |
| `shell.searchPlaceholder` | Search plans in Calgary |

Reused: `nav.home`, `nav.explore`, `nav.plans`, `nav.notifications`, `nav.unread_one` and `nav.unread_other`, `nav.signIn`, `nav.skipToContent`. The search field is named by `shell.searchPlaceholder`, because Explore has its own field named `explore.searchLabel`.

**Tests.** A component test for the current tab on each route, including `/c` and `/you/crews`; the unread label; `a11y.spec.ts`; every Playwright spec that used the old navigation.

### W3. Plan card, week strip and week maths (web)

**Scope.** `EventCard` rebuilt in place with three variants, used through `EventSummaryCard`, so Explore, Plans, community pages and profiles change with it. `WeekStrip` and `week.ts` are added but not yet used by a page.

**`EventCard` variants.** All take the same data. Everything shown is real: a line with no value is left out.

- **`photo`** (default). The cover at 150 px high with `rounded-lg`. Over its top left, a white chip with the host's avatar and "Dev is hosting", or the community's name for a community plan. Under the photo: the "when" line, the title as an h3 link that covers the card, one meta line, one line in `text-signal font-bold` while a paid plan is short, the friends line with faces, up to three tags, an optional reason line with an info icon, an optional button. With `note` set, a `Note` overlaps the bottom right of the photo.
- **No cover.** The photo's place is a `bg-signal-surface` block with the start time at `text-3xl` and "Sunday at Prince's Island Park" under it. Never a stock photo.
- **`row`.** A 76 px thumbnail (or the time on `signal-surface`), then status chip, "when" line at 13 px, title, meta, optional button. For plans the person is in, and for the second and later plans of a day.
- **`column`.** For the seven-column board: photo at 116 px, the same text, a full-width button.

**What the old card showed and where it goes.** The badge ("You're in", "You're hosting", "Cancelled by the host", "Waiting for the host", "You're on the waitlist", "Draft") is a chip above the "when" line: `bg-accent-surface text-accent-pressed` with a check for "You're in", `bg-surface-muted text-text-muted` for the rest. "Full" and "Full, join the waitlist" replace the count's second half. The payment note and "You won't be charged unless it happens." stay as the last lines. The date block goes: lists are grouped by day, and an ungrouped list puts the date in the "when" line.

**`WeekStrip`.** An `<ol aria-label>` of seven links, each at least 44 px wide and 66 px high: weekday at `text-xs`, day number at `text-lg font-bold`, and one mark. Marks: a filled `accent` dot (you're in), a `signal-line` ring (from your people), a `signal-line` diamond (go or no-go). One mark shows, in that order of priority; the link's words say all of them ("Thu 13. You're in for 1 plan. 1 go or no-go"). The link has no `aria-label`: its name starts with the "Thu 13" on the screen, so it can be spoken to, and the full date is the heading of the day it leads to. Today has `bg-surface-raised` and a border and `aria-current="date"`. A `selected` day (the create form) is `bg-accent text-on-accent`. Under 360 px the strip scrolls sideways so each day keeps 44 px. A key under it names the marks in use.

**`week.ts`** (in `packages/validation/src`, beside `startOfLocalDay` and `formatInZone`, which it uses, so the Expo app can import it in M2). It takes the few fields it reads as a structural type and does not import the API client. `weekDays(now)` gives seven Calgary dates from today. `buildWeek({ yours, events, now })` returns, per day: `mine`, `decisions`, `people`; plus `later` and the count of people's plans in the week (`peopleCount`). `dayItems(day)` puts the person's plans and the go/no-go moments in one list by time, `stripDays(week)` gives `WeekStrip` its counts, `isOnNow(event, now)` picks the "On now" line, `dayWords(day)` says what the line under a day holds, `notedPlans(days)` picks the plans that show the host's note, and `formatWeekDate(date, options)` writes a day. The rules are in [Decisions](#decisions-the-screens-depend-on).

**Files.** `components/{event-card,event-summary-card,person-chip}.tsx` and their stories and tests; new `components/week-strip.tsx` and story; new `packages/validation/src/week.ts` and `week.test.ts`, exported from the package's `index.ts`.

**States.** Each variant: with and without a cover, free and paid, short, at the minimum, confirmed, full, cancelled, ended, with a note, a title of 80 characters, a place name of 60 characters, an Arabic title, a community plan, friends going (one, three, eight), at 320 px, in dark.

**Copy.** New sections `planCard` and `weekStrip`, after `event`.

| Key | English |
|---|---|
| `planCard.isHosting` | {{name}} is hosting |
| `planCard.timeAt` | {{time}} at {{place}} |
| `planCard.timePlaceHidden` | {{time}}. The place is shared once you're in. |
| `planCard.dateTime` | {{date}}, {{time}} (used as the time in the lines above, and for a deadline) |
| `planCard.timeNear` | {{time}}. {{place}} (a private place, whose name is "Near Bridgeland") |
| `planCard.dayAt`, `planCard.dayNear` | {{day}} at {{place}}, {{day}}. {{place}} (the block with no photo) |
| `planCard.metaFree` | Free. {{count}} of {{max}} in. |
| `planCard.metaPaid` | {{price}} all in. {{count}} of {{max}} in. |
| `planCard.hopingFor` | {{name}} is hoping for {{min}}. |
| `planCard.happensIf_one` | Happens if {{count}} more is in by {{when}}. |
| `planCard.happensIf_other` | Happens if {{count}} more are in by {{when}}. |
| `planCard.enoughIn` | Enough people are in. It's decided {{when}}. |
| `planCard.seePlan` | See the plan |
| `planCard.inToo` | I'm in too |
| `weekStrip.label` | The next seven days |
| `weekStrip.today` | Today |
| `weekStrip.selected` | Chosen day |
| `weekStrip.in_one` / `_other` | You're in for {{count}} plan / You're in for {{count}} plans |
| `weekStrip.people_one` / `_other` | {{count}} plan from your people / {{count}} plans from your people |
| `weekStrip.decision_one` / `_other` | {{count}} go or no-go / {{count}} go or no-go decisions |
| `weekStrip.keyIn` | You're in |
| `weekStrip.keyPeople` | From your people |
| `weekStrip.keyDecision` | Go or no-go |

Reused: `event.free`, `event.fullFree`, `event.full`, `event.happening`, `event.friendsGoing_*`, `event.youreIn`, `event.youreHosting`, `event.cancelled`, `event.chargeNotice`, `plans.*`, `pay.onWaitlist`.

**Tests.** `week.test.ts`: a plan at 11:30 p.m. and one at 12:30 a.m. land on different days; a device set to another time zone gets the same days; a plan in progress since yesterday is under today; a go/no-go whose plan is beyond the week still shows on its deadline day; a passed go/no-go is dropped; a confirmed plan has no decision; day eight goes to `later`; empty input gives seven empty days. `event-summary-card.test.tsx` updated. Stories build.

### W4. Home, "Your week" (web)

**Scope.** `/home` rebuilt on `buildWeek`. The root has `data-page="wide"`.

**Layout.**

1. The date as a kicker and the h1 "Your week".
2. `WeekStrip` and its key (under 1280 px, and on day one at every width).
3. **Under 1280 px, the agenda:** one `<section>` per day with a 46 px rail (weekday at `text-xs` uppercase, day number at `text-2xl`; today in `text-signal`) and a 2 px `border-border` line. The h2 of each day is the rail, with the full date ("Thursday, May 13") for screen readers. In each day: the person's plans as `row` cards; go/no-go moments (a 40 px clock on `signal-surface`, two lines, the whole thing a link to the plan); then people's plans, the first as a `photo` card (at most 28rem wide, or a tablet shows a slice of the photo) and the rest as `row` cards. A `Note` shows on the first two photo cards of the page that have a host's note, and on no others.
4. **From 1280 px, the board:** seven columns of `column` cards with the same content; each column shows three cards and puts the rest in a "Show more" disclosure. The switch is a container query on Home's own width (74rem, which a 1280 px window has), in rem, so at twice the text size a wide window gets the agenda. Both are in the page and one is `display: none`.
5. "Later": plans beyond the seven days, the person's first, as `row` cards with the date, ten and then a "Show more" disclosure, with a link to Plans.
6. "Friends open to plans": rows with the avatar, the name, the text in quotes and "Until Sat 9:00 p.m.". Not placed on a day.
7. Announcements from followed communities: the three most recent, each a `Paper` with the community's name as a link.
8. The end line and a link to Explore.

**The button on a plan from your people.** In this pull request every plan gets "See the plan" (tone `secondary`), a link to the event page, where the join panel and all its states live. W6 then turns it into "I'm in too" for plans that can be joined in one step. A label that says "I'm in" must join, so it does not ship before the join does.

**The line under a day.** The agenda shows it for today ("Today. You're in for 1 plan."), for an empty day, and for a day with nothing of the person's own and more than one plan from their people ("Open. 2 plans from your people."). The board shows it for every day. The last empty day has "Make a plan".

**Left open.** At Calgary's midnight, or when the person comes back to the tab on another day, the page asks for itself again, so "Today" is never yesterday.

**Day one.** When `newHere` is true and the person has no plans: the strip with no marks, the paragraph, then `picks` if there are any, each on its day with "From Explore" over the list and its reason under the card; then up to three communities from `GET /v1/communities` as rows that link to the community, with a "Follow" button only when its join policy is open; then a link to Explore. A day of the strip with no pick leads to the start of the picks. Following from here says so in a line that takes the focus, because the button goes when day one ends. Someone with a plan but no people yet (they came by a friend's link) gets their ordinary week, with the communities under it. With no picks and no communities, today's note and its two buttons (`home.newHere`) show.

**States.** New person with picks, with communities only, with nothing; one plan; a busy day (six plans, two decisions); an empty week with plans later; today with a plan in progress; a paid plan short, at its number, confirmed; a plan with no cover; a requested spot; a hosted plan; a cancelled plan the person was in (as the API returns it today); a title of 80 characters; loading (a new `loading.tsx`: the strip and three day rows as skeletons); error (the existing `(app)/error.tsx`); signed out (the existing redirect); 320 px; dark.

**Files.** `app/(app)/home/page.tsx`, new `home/loading.tsx`, new `home/{your-week,agenda,board,decision,plan,below,show-more,follow,new-day}.tsx`, `home/sample.ts` for the test and the stories. `components/avatar-photo.tsx`: a photo that fails to load shows the person's initials.

**Copy.** New section `week`, after `home`.

| Key | English |
|---|---|
| `week.title` | Your week |
| `week.nothingOn` | Nothing on. |
| `week.open` | Open. |
| `week.nothingFromPeople` | Nothing yet from your people. |
| `week.onNow` | On now, until {{time}} |
| `week.decision` | {{time}}. Go or no-go for {{title}}. |
| `week.decisionNeeds_one` / `_other` | Needs {{count}} more by then. / Needs {{count}} more by then. |
| `week.decisionEnough` | Enough people are in so far. |
| `week.showMore_one` / `_other` | Show {{count}} more / Show {{count}} more |
| `week.showLess` | Show less |
| `week.later` | Later |
| `week.end` | That's your week. |
| `week.endCount_one` / `_other` | That's your week. {{count}} plan from your people. / That's your week. {{count}} plans from your people. |
| `week.dayOne` | Nothing in it yet, which is normal on day one. Plans from friends and from communities you follow land on their day here. |
| `week.picksTitle` | A few plans to start with |
| `week.picksBody` | From Explore. All of them are on this week. |
| `week.communitiesTitle` | Or start with a regular thing |
| `week.communitiesOnly` | Start with a regular thing (when there are no picks above it) |
| `week.communitiesBody` | Follow a community and its plans show up in your week. |
| `week.followName` | Follow {{name}} (the button's name for a screen reader) |
| `week.nowFollowing` | You're following {{name}}. Its plans show up in your week. |
| `week.seeExplore` | See everything in Explore |

Reused: `weekStrip.*`, `planCard.*`, `explore.forYou` and `explore.popular` (the reason under a pick), `home.openToPlans`, `home.openUntil`, `home.announcement`, `community.announcements`, `home.explore`, `home.newHere`, `home.findCommunities`, `home.seeYourPlans`, `shell.makePlan`, and the community follow keys already used on `/c`.

**Tests.** Component tests for the day order, the two-note limit and day one; a new `e2e/a11y-home.spec.ts` with Home at 320 px and in dark; the Home parts of the Playwright specs.

### W5. Event page (web)

**Wait for** #141 and #143 to merge: both edit `paid-panel.tsx`. Do not change what the join panels do, only where they sit and how they look.

**Layout on a phone**, top to bottom. Existing pieces are named so none is lost.

1. Status banner, when there is one (cancelled, not happening, ended, draft, started).
2. The cover at 270 px, edge to edge, or the no-photo block.
3. "When" line (day, start and end), with the repeat label when the plan repeats; the title (h1, `text-2xl`, and `text-3xl` from 768 px); "Hosted by" with the avatar, and "Posted in" for a community plan.
4. The host's note as a `Note`, when there is one.
5. Tags.
6. **The summary box** (`Paper`): two cells, the price ("$33 all in", or "Free") and the count ("6 of 11 in"), with one line under the count: "Needs 2 more by Thu, 7:00 p.m." in `text-signal` while a paid plan is short, "It's happening" once confirmed, "Sam is hoping for 6." for a free plan under its minimum. Also "Enough people are in. It's decided Thu, 7:00 p.m." once a paid plan has its number, "N spots left" for any other free plan, and "Full" or "Full, join the waitlist". Under both, for a paid plan that is open: a shield and "You won't be charged unless it happens.", except to the host, and except while a payment of this person's is still being checked. The price is what this person would pay: someone rejoining after go/no-go already paid the Outpost fee, so theirs is "$30 all in". The panel below doesn't repeat the price or the promise; it has the split of host's price and fee, and the exact amount on the button. Someone who can't join without an invite reads nothing about their own card, the waitlist or leaving. Under 360 px the cells stack. A cancelled or called-off plan has no box.
7. **`#join`: the join section.** The existing `JoinPanel` or `PaidPanel`, the host's buttons (Manage, Edit), "Sign in to join", "Finish setting up to join", the suspended line, "Paid events aren't available yet.", then `GoQuietly` and `InviteFriends`. Rendered once.
8. "What happens, in order" (see below).
9. "Coming on your own?", when `arrivalNote` is returned: the heading, one sentence, and the note signed "Sam, your host".
10. "Who's in": faces and names from `going.named`, "N more going" and "N more going quietly" by the existing `goingRest`, and "8 makes it happen. Room for 11." for a paid plan or "Room for 11." for a free one.
11. Where: the place line, the venue-confirmed label, "Open in maps", the Trailhead map for a public place, or "The place is shared once you're in."
12. About (the description), then what leaving costs.
13. After the event: `AfterEvent`, the recap section, the chat link.
14. Share, then Report.
15. For a signed-out viewer: "New to Outpost?".

**The commit bar.** In one column, when the viewer has no spot and the plan can be joined, a bar sticks to the foot of the screen (`bg-surface-raised`, a border on top, safe-area padding): the price and "No charge unless it happens." on the left, a "Count me in" button on the right that scrolls to `#join` and moves focus to its first control. It hides while `#join` is on screen. It is a link, not a second copy of the join logic. It is `sticky` and the last thing in the page, so it comes to rest above the footer and needs no padding; in a window under 480 px high, or on a phone at twice the text size, it does not stick. While it sticks, the page's `scroll-padding-bottom` is its measured height, so keyboard focus is never behind it. The page sets `viewport-fit=cover`, because without it the safe-area insets are zero on an iPhone; the `body` has the left and right insets as padding, so the page stays clear of the notch in landscape. What it says follows the state: "It's happening" once confirmed (joining then charges at once), "Full" and "Join the waitlist" on a full paid plan, "Free" with the count, "Ask to join" where the host approves. No bar on a full free plan, or when payments are off or the account is suspended.

**Wide (1024 px and up).** A container query on the page (58rem), so twice the text size gets one column. Two columns, `minmax(0,1fr)` and 384 px, 56 px apart, in a 1168 px frame (`data-page="wide"`). The right column is a sticky `Paper` (`rounded-[20px] shadow-raised`) holding the summary box's content and the join section. There is no bar. The card sticks only in a window at least 44rem high, and scrolls inside itself if it grows past the window. The join section is still rendered once: the right column is the same element, placed by the grid.

**"What happens, in order".** An ordered list with a dot per step: `signal-line` for money steps, `accent` for the day.

| Step | Shown when | Text |
|---|---|---|
| Say you're in | paid, open, viewer not in | "Today" over "Say you're in", then "You add a card. Nothing is charged unless it happens." |
| Go or no-go | paid, not yet decided | the go/no-go date over "Go or no-go", then "If 8 people are in, it's on and your card is charged $33.00. If not, nobody pays." To the host, someone on the waitlist, a visitor to a full plan and someone whose card failed: "each person going is charged $33.00". |
| Meet | always | the start date and time over "Meet at Sunalta LRT station" (a private place, for those who may see it, by its address), or over "Meet up" with "The place is shared once you're in." |
| The day | one per line of `dayPlan` | the line as written |

A free plan with no `dayPlan` would have one step, so the section is left out. So is a plan that is over or called off: none of it will happen.

**The link preview** (`opengraph-image.tsx`) reads the event as a signed-out visitor whoever asks, so a private event has no details in it, and is cached for five minutes. It has the day, the title, the times, the public place line and the price. It has no count, because chat apps keep the picture. Its fonts are in `apps/web/assets/og-fonts`.

**Files.** `app/(app)/e/[slug]/{page,join-panel,paid-panel,price-lines,social,opengraph-image}.tsx`; new `summary-box.tsx`, `timeline.tsx`, `commit-bar.tsx`, `arrival.tsx` beside them, and `view.ts`, which holds the rules for what they say; tests.

**States.** Every state in screen 4.1 of the [screen inventory](../product/screen-inventory.md): open, filling, confirmed, full and waitlist, not happening, cancelled, completed, approval required, invite only, place hidden, you're in, you're hosting, after the event. Then: signed out, half set up, suspended; free and paid; payments off; a 3-D Secure step, a failed hold, a waitlist offer; no cover; no note, no arrival note, no day plan (each alone and all together); a private place seen by a stranger and by someone going; 80-character title, 2,000-character description, six day steps of 60 characters; loading and error as today; 320 px; dark.

**Copy.** New section `eventPage`, after `planCard`.

| Key | English |
|---|---|
| `eventPage.order` | What happens, in order |
| `eventPage.today` | Today |
| `eventPage.sayIn` | Say you're in |
| `eventPage.sayInBody` | You add a card. Nothing is charged unless it happens. |
| `eventPage.decision` | Go or no-go |
| `eventPage.decisionBody_one` / `_other` | If {{count}} people are in, it's on and your card is charged {{amount}}. If not, nobody pays. |
| `eventPage.decisionBodyOthers_one` / `_other` | If {{count}} people are in, it's on and each person going is charged {{amount}}. If not, nobody pays. |
| `eventPage.meetAt` | Meet at {{place}} |
| `eventPage.meetUp` | Meet up |
| `eventPage.needs_one` / `_other` | Needs {{count}} more by {{when}}. / Needs {{count}} more by {{when}}. |
| `eventPage.alone` | Coming on your own? |
| `eventPage.aloneBody` | Here is what happens when you get there. |
| `eventPage.yourHost` | {{name}}, your host |
| `eventPage.whosIn` | Who's in |
| `eventPage.makesIt` | {{min}} makes it happen. Room for {{max}}. |
| `eventPage.roomFor` | Room for {{max}}. |
| `eventPage.leaveFree` | Change of plans? Leaving is free until {{when}}. |
| `eventPage.leaveAfter` | After that, the refund policy is: {{policy}}. The Outpost fee isn't refunded. |
| `eventPage.newHere` | New to Outpost? |
| `eventPage.newHereBody` | It's a Calgary app for plans in real life. A paid plan happens when enough people are in, or nobody pays. |
| `eventPage.howItWorks` | How go/no-go works |
| `eventPage.noAccount` | No account yet? You make one on the way. |

Reused: everything in `event.*` and `pay.*` the page uses today, `planCard.hopingFor`, `pay.allIn`, `pay.noChargeUnless`, `pay.policy_*`. "How go/no-go works" links to `/help#go-no-go`.

**Tests.** `join-panel.test.tsx` and `social.test.tsx` stay green without loosening. New tests: the timeline's steps for free, paid open, paid confirmed and no day plan; the arrival section absent when the API sends null; the bar absent for a viewer with a spot, a host and a plan that cannot be joined. A new `e2e/a11y-event.spec.ts` with a free and a paid page at 320 px and in dark. All of `events-free`, `paid`, `paid-guest`, `paid-host`, `go-no-go`, `requests-and-places`, `privacy` and `public` specs.

### W6. After joining (web)

**Scope.** A page at `/e/[slug]/in`, screen 4.5. Joining with the result `going` goes there: from the join panels, after a 3-D Secure step that ends well, and from "I'm in too" on Home. A request, a waitlist place and a failed hold stay on the event page as today. A viewer who is not going is sent back to the event page, and so is anyone with a bank check to finish or a card that failed, a host, and everyone once the plan is over or called off. The page asks the API each time, so a reload, the back button or a visit a week later shows what is true then. The address is only the plan's: it never carries the invite token, which someone going no longer needs.

**"I'm in too" on Home.** A plan from your people that is free, open to anyone and has room gets "I'm in too" (tone `line`) in place of "See the plan". It posts `joinFromHome`, which reads the plan again (Home may have been open for hours, and a button that said neither price nor "ask" must not join a plan that now has one), runs the existing `joinEvent` and goes to the new page. A second tap ends on the same page: the API counts a person once. If the join is refused, the person lands on the event page. When the page's own state doesn't explain it, a line above the join button does ("It's full. Try another date, ..." or `joined.notYet`), with the focus on it; `?join=no` asks for that line, it is only shown while it is true, and it leaves the address at once. A half set up account finishes setting up first, as from the event page. Paid, approval, full and invite-only plans keep "See the plan", and so do the first plans from Explore on day one: "too" is about people you know. The rule is `joinsInOneStep` in `packages/validation/src/joined.ts`, for M2 as well.

**Two forms.**

- **Paid, open and still short of its minimum after this person joined:** "You're in, Noor." as a kicker, then the h1 "That makes 7. One more and it's on." (or "3 more and it's on."), then "Ski day at Sunshine needs 1 more by Thursday, 7:00 p.m.". The kicker is inside the h1, so both are read out together. Then "Know someone who'd come?" with a card of the plan (cover, title, date, count) and the existing `ShareButtons`. Then the money card, the go/no-go line, "Add to calendar".
- **Every other case** (free, or paid and at its number, or confirmed): a check in a green circle, the h1 "You're in, Noor.", "Ski day at Sunshine is in your week." (or "is in your plans." beyond seven days). A `WeekStrip` with this plan's marks only, shown when the plan is within the seven days. The go/no-go row for a paid plan not yet decided ("Enough people are in so far", since a plan that is short has the first form), and the plan as a `row` card without its money lines, each under its day. The strip's days lead to Home. Then the money card for a paid plan, "Add to calendar" (primary) and "Share the plan" (secondary).

Both end with the existing `GoQuietly` switch and "I can't make it" with what leaving costs now, using the existing leave flow: "Free until Thu, 7:00 p.m." before go/no-go, the refund policy after it, and nothing on a free plan or while a payment is being checked. After leaving, the person is on the event page. Once the plan has started there is no way to leave, so the line goes.

**An invite-only plan** has no share buttons here: the API gives its link to hosts only, and the plain address would not open for a friend. Where the host lets guests invite, "Invite friends" stands in their place.

Which form shows, and the numbers in it, is `joinedMoment` in `packages/validation/src/joined.ts`.

**The money card** uses the existing words for the person's payment state: `pay.state_held`, `pay.state_committed`, `pay.state_captured`, and `pay.checking` while a check is still running. It never says "Not charged" for a payment still being checked, and the plan cards on Home and Plans no longer say "You won't be charged unless it happens" to that person either. On a confirmed plan whose charge has not gone through yet it is `pay.state_charge_pending`. The card's name is under it ("Visa ending 4242").

**Not built:** the line about an email with a calendar file. No such email is sent when someone joins (as of 2026-12-22). "This is what they see when you send the link": the real link picture has no count, so the sentence would not be true of the card.

**Files.** New `app/(app)/e/[slug]/in/{page,joined,view,leave,share-plan,card-name}.tsx`, `focus-on-arrival.tsx` beside the event page, `home/in-too.tsx`, and `packages/validation/src/joined.ts`; the success paths in `join-panel.tsx`, `paid-panel.tsx` and `app/(app)/e/actions.ts`; the button in `app/(app)/home/plan.tsx`.

**States.** Free; paid with a hold; paid with a saved card; paid and charged now (already confirmed); payment still being checked; one short, several short, exactly at the minimum; beyond seven days; no cover; opened by someone not going; opened again later (it still works, as a summary); 320 px; dark. Focus lands on the h1 when an action in the app led here, and that is the only announcement. A page loaded from its address starts at the top, like any other.

**Copy.** New section `joined`, after `eventPage`.

| Key | English |
|---|---|
| `joined.title` | You're in, {{name}}. |
| `joined.inWeek` | {{title}} is in your week. |
| `joined.inPlans` | {{title}} is in your plans. |
| `joined.oneMore` | That makes {{count}}. One more and it's on. |
| `joined.moreNeeded` | That makes {{count}}. {{need}} more and it's on. |
| `joined.needsBy_one` / `_other` | {{title}} needs {{count}} more by {{when}}. / {{title}} needs {{count}} more by {{when}}. |
| `joined.knowSomeone` | Know someone who'd come? |
| `joined.decisionBody_one` / `_other` | {{count}} of the {{min}} needed is in. You get a notification either way. / {{count}} of the {{min}} needed are in. You get a notification either way. |
| `joined.decisionEnough` | Enough people are in so far. You get a notification either way. |
| `joined.share` | Share the plan |
| `joined.freeUntil` | Free until {{when}}. |
| `joined.notYet` | That didn't go through, so you're not in yet. Check the plan and try again here. |

Reused: `eventPage.decision`, `planCard.inToo`, `errors.api.event_full`, `event.addToCalendar`, `event.goQuietly`, `event.goQuietlyHelp`, `event.leave`, `event.shareWhatsApp`, `event.copyLink`, `pay.state_*`, `pay.checking`, `weekStrip.*`.

**Tests.** Which form shows for each case above; the redirect for someone not going; the button rule on Home (free and open with room joins; everything else links); `events-free` and `paid-guest` specs follow the new page; a new `e2e/a11y-joined.spec.ts`.

### W7. Make a plan (web)

**Wait for** W5, so that anything a host writes is visible on the page staff open from a report.

**Scope.** The create and edit form reordered to start with the day, and the three new fields. The server action and its validation keep their shape; the three fields are added to it.

**Order.**

1. **Which day?** A `WeekStrip` of the host's own week with `selected`, "Pick a later date" opening the browser's own date field, a hint panel ("Saturday is clear for you." or "You're in for 1 plan on Saturday."), then start time and duration, then repeat.
2. **What and where.** Title, place (the venue picker, the private-place switch and its fields as today), cover photo, "A note in your own words" drawn as a `Note` with a counter, description, tags.
3. **How it goes.** "What happens when people arrive?" and "How the day goes", both optional.
4. **Spots and money.** Minimum and maximum, price with the all-in preview, go/no-go hours with the date it works out to, refund policy, the payout line. As today, hidden when payments are off.
5. **Who can join.** As today, with the place-reveal choice, guests can invite, and the community choice.

With a private place chosen, a line under the note and the day's steps says they are public.

**Settled while building (2026-12-23).**

- The strip's days are buttons here (`WeekStrip` with `onPick`), not links: a link followed before the page is ready would lose what was typed. The one chosen has `aria-pressed`.
- Date and time are the browser's own fields, so a phone opens its own picker. The date field shows after "Pick a later date", for a date past the week, and when the date is missing; then it stays.
- The day hint says nothing when it isn't known: a day past the week, a day with only a request or a waitlist place, or when Home didn't load. The event being edited doesn't count against its own day.
- Under the arrival note, who can read it follows the choices made: anyone when the place is shown to everyone, otherwise the host and the people who are in.
- The form always sends the arrival note, so the API never clears it on a change of place. When a saved plan's place changes, or a hidden place is about to be shown to everyone, the form says to check the note, next to that choice, with a button that goes to it.
- "Too long" shows while typing, by the API's own rules, and nothing typed is cut off. A link is refused on submit.
- The change-upcoming-dates form of a series (on the manage page) has the three texts too. It names the dates that kept their old arrival note (`arrivalNoteKept`).
- The sentence under the minimum fits the price: free, or paid with its go/no-go.
- A field's error goes when that field changes. Focus and the alert at the end don't move.
- If the server can't be reached, the form stays with everything in it and says it didn't work.
- "Save draft" comes before "Publish", as drawn, so Enter in a field saves a draft.
- With a private place, "Show the exact place" is not offered: the API only ever shows a private address to the people who are in.
- With payments off, step 4 is "4. Spots".

**Files.** `app/(app)/create/{page,event-form,plan-form,actions}`, `app/(app)/e/[slug]/edit/page.tsx`, the series edit (`app/(app)/e/{series-form,actions}.ts`, `e/[slug]/manage/{page,controls}.tsx`), `components/week-strip.tsx` (`onPick`), `components/photo-upload.tsx` (a small size), and their tests.

**States.** New, edit, edit with locked fields, a draft, a repeating plan, a private place, payments off, no payout account, a validation error on each new field, a server error with every value kept (`forms-keep-input`), 320 px, dark.

**Copy.** New section `createPlan`, after `create`.

| Key | English |
|---|---|
| `createPlan.intro` | Start with the day. The rest follows. |
| `createPlan.stepDay` | 1. Which day? |
| `createPlan.stepWhat` | 2. What and where |
| `createPlan.stepHow` | 3. How it goes |
| `createPlan.stepSpots` | 4. Spots and money |
| `createPlan.stepWho` | 5. Who can join |
| `createPlan.laterDate` | Pick a later date |
| `createPlan.dayClear` | {{day}} is clear for you. |
| `createPlan.dayBusy_one` / `_other` | You're in for {{count}} plan on {{day}}. / You're in for {{count}} plans on {{day}}. |
| `createPlan.note` | A note in your own words (optional) |
| `createPlan.noteHelp` | Shows on the plan as a note from you. Anyone can read it. |
| `createPlan.count` | {{used}} of {{max}} characters. |
| `createPlan.arrival` | What happens when people arrive? (optional) |
| `createPlan.arrivalHelp` | People coming on their own read this first. |
| `createPlan.arrivalForAll` | Anyone can read it, because the place is shown to everyone. |
| `createPlan.arrivalForGoing` | Only you and the people who are in can read it. |
| `createPlan.arrivalMoved` | The place is different now. Check that your arrival note still fits. It stays as it is until you change it. |
| `createPlan.arrivalOpened` | Everyone will see the exact place, so anyone can read your arrival note too. Check it before you save. |
| `createPlan.goToArrival` | Go to the arrival note |
| `createPlan.dayPlan` | How the day goes (optional) |
| `createPlan.dayPlanHelp` | One step per line, up to 6. For example: 9:00 a.m. First runs. |
| `createPlan.keepAddressOut` | Anyone can read the note and the day's steps, so keep your address out of them. |
| `createPlan.goNoGoDate` | That is {{when}}. |
| `createPlan.stepSpotsFree` | 4. Spots |
| `createPlan.spotsHelpPaid` | A paid event only happens if the minimum is in by the go/no-go time. If not, nobody is charged. |
| `createPlan.seriesNoteMoved`, `createPlan.seriesNoteKept_one` / `_other` | On the series edit: a new place, and the dates that kept their old arrival note |

Reused: every `create.*` and `pay.*` key the form uses today, `shell.makePlan` as the title.

**Tests.** The form sends the three fields and shows their errors; the day hint; the private-place warning; edit round-trips the three fields; `paid-host` and `series-and-session` specs.

### W8. Explore, Plans and People (web)

**Scope.** These already carry the new look. This pull request fixes what the in-place change left odd.

- **Explore:** uses the wide layout (`data-page="wide"`), so a day with one plan doesn't leave half a grid empty and the page is shorter.
  - Search: one field. From 62rem of header width a member has it in the header, so the page's own field steps aside. The header's field searches everything, so while a date, an interest or "Near me" is on, a second field beside the count says "Search within these filters". Every search on the page keeps the filters that are on, "Near me" and "By area" included. "Clear filters" empties the field.
  - "Near me" is a chip after the dates, and the date chips wrap on a phone, so none is off the screen. In the rows that swipe (interests, "For you", "Popular"), Tab brings the whole chip or card into view.
  - "For you" and "Popular" keep the photo card: a row to swipe on a phone, two across, then four across. A plan in "For you" isn't repeated in "Popular".
  - "All events" is a visible heading with "List" and "By area" beside it. With a filter on, the heading is the count.
  - The list itself is `PlanDays` (`components/plan-list.tsx`): the day beside its plans, each plan a `row` card, with its tags under it. "By area" and "Near me" use the same rows.
  - "Find your people" is a hint panel.
- **Plans:** the three tabs are filter chips (`aria-current` as before), the list is `PlanDays`, and the empty state is a sentence and a button.
- **People:** a row of three chips at the top of `/you/people`, `/you/crews` and `/c` (Friends, Crews, Communities), so the People tab reaches all three. On `/c` only a member gets them: two of the three need an account.
- Community cards: flat, the cover with `rounded-lg`, as many across as fit.
- **No `loading.tsx` on Explore or `/c`.** They work without JavaScript today, and a streamed page would stay on its skeleton there.

**Files.** `app/(app)/{explore,plans}/**`, `you/people/**`, `you/crews/**`, `c/**`, new `components/plan-list.tsx`.

**Copy.** New section `peopleHub`, after `shell` (a `people` section already exists and is not touched): `peopleHub.friends` "Friends", `peopleHub.crews` "Crews", `peopleHub.communities` "Communities". New section `exploreList`, after it: `exploreList.searchWithin` "Search within these filters".

**Tests.** `explore` and `communities` specs, new `a11y-explore.spec.ts`; the existing `a11y.spec.ts` stays green.

### W9. The other web screens

A pass over notifications, profile, You and settings, onboarding, help, the venue answer page, the admin console, error and not-found pages: remove the leftovers of the old look (a heading that relied on the dashed rule, a panel that relied on tilt for separation, the highlighter mark), check each at 320 px and in dark. Rename the `screenshots.yml` job and its script labels, and the stories that name the old look. No behaviour changes. Size M, mostly small edits in many files, which is why it runs beside anything except W2.

**Settled while building (2026-12-23).**

- Shared classes: `fieldBox` (`components/field-styles.ts`) for every plain field, `badgeStyles` for a short state ("Default", "Paid"), `titleLink` for a title in a list that may take two lines.
- Yellow is gone from Outpost's own words: the welcome promise, the draft notice on legal pages and "open to plans" are green hint panels.
- Two `not-found.tsx` files, one at the root and one under the header, replace Next's bare white page. The staff console shows the second to anyone who isn't staff, and no longer names itself in the tab's title. New section `notFoundPage`, after `exploreList`.
- Emails have one layout, `apps/api/src/notifications/email-layout.ts`, with the light and dark values of the roles written out: inline for light, a `prefers-color-scheme` rule for apps that support it. The data export's page uses the same colours. The words are unchanged.
- The header's avatar link is named "Your profile, JM" while it shows initials. Tags on an Explore row are inside the card, so tapping one opens the plan.
- At 320 px with 200% text no page here scrolls sideways. On Home the cause was the start time on a plan with no photo; it now shrinks with its card.
- No story named the old look, so only the workflow's job and artifact were renamed.
- The manage page (`e/[slug]/manage/**`) and the join panels followed in a pull request of their own. The host's page now starts with the count and the share buttons, then requests waiting, then who is in, then the venue, the group chat, photos, the invite link, the series and cancelling. It has never said when a paid plan is decided or how many it still needs; the event page tells the host that. Adding it here is new content, so it was left out.

### M1 to M4. The Expo app

The app keeps its five bottom tabs (Home, Explore, Create, Plans, You) and its header with the wordmark and the bell, as settled on 2026-12-11. It takes the look, the Home, the event page, the moment after joining and the create order. It stays light only.

| # | Scope | Files |
|---|---|---|
| **M1** | Wait for #140. `fonts.ts` and `theme.ts` without Shantell Sans (`fonts.heading` points at the bold body face until X1); new roles in `colors` (`surfaceRaised`, `signal`, `signalLine`, `signalSurface`, `onSignalSurface`, `onNote`, `onNoteMuted`); `Card`, `Button`, `Chip`, `SpotsBar`, `EventCard` as on the web; no pinning; tab bar tint `signal`; a `Note` and a `WeekStrip` component. `docs/architecture/mobile.md` fonts row. | `src/lib/{theme,fonts}.ts`, new `src/lib/{plan-card,week-strip}.ts`, `src/components/{text,card,button,chip,spots-bar,event-card,wordmark}.tsx`, new `src/components/{note,week-strip}.tsx`, `src/app/(tabs)/_layout.tsx` |
| **M2** | Home as the agenda list (no board), under the `WeekStrip` from M1. `buildWeek` comes from `@outpost/validation`, where W3 put it. Day one shows the picks and the communities as on the web. Buttons follow the W6 rule. | `src/app/(tabs)/index.tsx`, new `src/components/{agenda,home-sections}.tsx`, new `src/lib/{home-week,home-join,use-now}.ts` |
| **M3** | The event page in the W5 order with the join section in the flow and a bottom bar; the after-joining screen as a route. | `src/app/e/[slug]/index.tsx`, new `src/app/e/[slug]/in.tsx`, `src/components/{join-panel,paid-panel,go-quietly,invite-panel}.tsx` |
| **M4** | The create form in the W7 order with the three fields; Explore and Plans checked. | `src/app/(tabs)/{create,explore,plans}.tsx`, `src/lib/create-event.ts` |

States, copy keys and tests are those of the matching web pull request. Each screen keeps its screen-reader announcements (`lib/announce.ts`) and its touch targets (44 points, 48 on Android with `hitSlop`). M1 to M4 are checked by type-check, lint, unit tests and the bundle, and on an Android emulator at normal and largest text size ([mobile.md](../architecture/mobile.md)). iOS is not checked yet.

**Settled while building M1 (2026-12-23).**

- Headings have a line height of 1.2, not the web's 1.1: Android cuts off the bottom of g, p and y at 1.1.
- Android measures a label a little narrower than it draws it and drops its last word or letter. `Text` ends with a tiny space to make room, so every label goes through it.
- Text grows with the phone's setting up to 1.6 times, the two large headings up to 1.4.
- The fonts load at start-up, so M1 needed no new development build.
- A plan card is one link, and its button (`action`) sits under it, not inside: VoiceOver can't reach a button inside a link. The card's words are in `lib/plan-card.ts`.
- The strip's days are 48 points wide and may use part of the page margin, so seven fit a 360-point phone. On a narrower one the strip scrolls.
- Buttons and chips have a corner radius of 30, not a full pill: the corners cut into a label of three lines.
- A screen's footer bar stays on the canvas colour, because the safe area under it does.
- `pinning.tsx`, `Fastener`, `TearOffProvider`, `useTearOff` and the uses of `radius.hand`, `pin`, `tape` and `highlight` are gone from the app already.

**Settled while building M2 (2026-12-23).**

- The rules and words of Home are in `lib/home-week.ts`, without React Native, so they are unit-tested.
- A day of the strip scrolls to that day and takes the screen reader to its heading. With reduced motion on, the page jumps instead.
- "I'm in too" follows `joinFromHome` on the web. Where it leads is one function, `pathAfterJoin` in `lib/home-join.ts`: the screen after joining (M3). A refused join opens the event page with `join=no`, which says why above the join section, as on the web. With no connection the person stays on Home and the reason is above the button. Someone who went to another screen meanwhile is not pulled back.
- Home reads the time again at Calgary's midnight, when the app comes back to the front and when the person returns to the tab. A new date also loads Home again.
- The pull spinner shows for a pull only. When Home can't load again, what was there stays, with the error above it.

**Settled while building M3 (2026-12-23).**

- The rules for what both pages say are in `packages/validation/src/event-page.ts`, used by the web and the app: the lines under the count, the promise about the card, the steps, the bar, what leaving costs, the money line after joining. So `@outpost/validation` now depends on `@outpost/i18n`. The days, prices and status questions they need moved there too, one copy instead of two.
- The bar is the screen's footer, above the home indicator and the keyboard. It goes while at least 48 points of the join section are on screen, and jumps there without a slide when pressed. At twice the text size, or in a window under 480 points high, it is the last thing on the page. The app is portrait only, so the second is for split screen.
- While the payment of someone who has had a spot has not been read, or can't be, neither page says "You won't be charged unless it happens" or that leaving is free. The event's own `viewer.paymentChecking` can't decide it: the API leaves it out for a hold.
- There is no map in the app: "Where" has the place line and "Open in maps". A private place is looked up by its address, because its point is only the area.
- The host, the people who are in and the community open their pages for someone signed in. Those screens need a session, so a visitor sees plain names.
- Joining opens `/e/[slug]/in` over the event page only when the payment, just read again, says the person is in and still on this screen. Back returns to the event page. Someone who isn't going is taken to the event page, and so is a visitor.
- After joining, each day is a heading with the go/no-go or the plan under it, in and beyond the week. The strip's days go back to the Home that is already open.
- The screen after joining has the phone's own share sheet beside WhatsApp and Telegram, where the web has "Copy link".

**Settled while building M4 (2026-12-23).**

- The form starts with three fields: the day, the title and the place. The rest is five folded parts in the W7 order, each with its value under its title. The start time is one of them, right under the day: it starts at 6:30 p.m., as on the web.
- The web's form rules (`plan-form.ts`, `price.ts`) and the day grouping of Explore and Plans moved to `packages/validation`. The web uses them from there and does what it did.
- The app's form now has everything the web's has but the cover photo, which stays on the web with editing: uploading one needs the check for approved photos, and is a piece of its own. The defaults (4 to 12 people) and the lengths are the web's.
- A refusal to publish that one field can answer keeps the form open on the draft the API already holds, where the web goes to its edit page: the app has none.
- "Pick a later date" opens Android's own dialog. iOS has no dialog, so its date field shows with the first day after the strip.
- Explore and Plans draw only the rows near the screen. "By area" and the communities on Explore stay on the web; the app has communities under You.
- A row can show its tags (`showTags`), as on the web.

### X1. Clean up

After everything else. Remove: roles `pin`, `tape`, `highlight`, `on-highlight`; `radius.hand`; `rotate.card-*`; `motion.duration.tear`; `font.heading`; `pinning.tsx`, `Fastener`, `TearOffProvider` and `useTearOff` on the web (M1 removed them from the app); `EventBoard` (no page uses it since W8); the classes `rounded-hand` and `font-heading`; strings no longer used. Rename `board.tsx` to `surfaces.tsx`. Remove the old pairs from the contrast test. Size S in lines of logic, wide in files: do it alone, with nothing else open.

**Settled while building X1 (2026-12-23).** Nothing a person sees changed.

- The wordmark and the map pins used `pin`. They now use `brand`, which has the same two values.
- Headings take their typeface from the page, since it is the same one. The app's `fonts.heading` is `fonts.bodyBold`.
- No font file was left to remove: W1 and M1 took Shantell Sans out.
- 52 strings that no code named were removed, older ones included. `errors.event.chatLinkQuery` and `errors.community.chatLinkQuery` look unused but are built from a prefix in `packages/validation/src/chat-links.ts`.
- The photo piece keeps the name `Polaroid`: it is a plain photo.

**Left out of the build:**

- Nothing shows how many people come on their own, how far a plan is, which friends are free, or an email with a calendar file: the data does not exist ([open-questions.md](../open-questions.md#from-the-your-week-plan-2026-12-22)).
- The host's page does not say when a paid plan is decided or how many it still needs. The event page does.
- The app is light only. It has no edit page and no cover photo on the form, no map on the event page, and no "By area" or communities on Explore.

## Decisions the screens depend on

These are settled for the build. The reasons are in [ADR 0062](../adr/0062-your-week-and-plain-look.md).

**The week.**

- Seven days from today, in Calgary time (`America/Edmonton`, [ADR 0035](../adr/0035-calgary-time-and-stale-time-zone-data.md)). The day of a plan is the date part of its `startsAtLocal`. The viewer's device time zone is never used to choose a day.
- A plan after midnight belongs to the day it starts on. No "late Friday night" wording.
- Today shows what the API still returns: the person's plans that have not ended, and people's plans that have not started. A plan of the person's that started before today and is still running is under today with "On now, until 2:00 a.m.".
- Order inside a day: the person's plans and go/no-go moments together by time, then people's plans by time.
- A go/no-go moment is shown for a paid plan with status `open` and a `goNoGoAt` still ahead and inside the seven days, whether or not the person is in. It says how many more are needed, or that enough are in so far. It is on the deadline's day even if the plan itself is later.
- Strip marks: the dot means going or hosting. A requested spot or a waitlist place shows in the day with its chip and does not count for the dot.
- Beyond seven days: the "Later" list. The strip never scrolls to another week.
- The end line counts people's plans inside the seven days.

**What Home keeps from before.** Friends open to plans and community announcements stay, below the week, only when they have content. "Your plans" as its own section goes: those plans are now in their days and in "Later". Recap photos were never returned by `GET /v1/home` and are not added.

**The Explore plans for a new person.** Returned only while all of these hold: no friends, no active community membership, no spot or request and no hosted plan in progress or starting within 30 days. Any one of them ending the condition empties the list on the next load. They can come back if the person returns to that state. Each shows `explore.forYou` or `explore.popular` as its reason. No distance and no interest name.

**The host and the count.** `spots.taken` counts guests. The host cannot join and is never in it. "8 makes it happen" and "Room for 11" are about guests. "That makes 7" after joining is `spots.taken` read after the join.

**The moment after joining.** The "one more and it's on" form is for paid plans only. A free plan has no go/no-go and happens whatever the count, so it never says "and it's on".

**The arrival note and private places.** Shown only where the exact place is shown. For a private place, or a venue revealed after approval, that is hosts and people going. See A1, point 5.

**Open to plans.** A note has text and an expiry, not a day. It is not put on a day, and the create form does not say who is free.

**Names of people going.** As today: `going.named` holds only the people this viewer may see. A signed-out viewer usually sees counts only.

**Dark mode.** On the web, complete, following the system, with the values in [Tokens](#tokens). The white chip over a photo uses `bg-surface-raised` at 95%. Photos are not dimmed. The Expo app stays light.

**The note.** Yellow, tilted 1.4 degrees, static. At most two on a screen. Only for words a person wrote: the host's note, the arrival note. Hints from Outpost use the green hint panel.

## States every screen covers

Each screen pull request lists its own. The common set, to tick in the pull request:

- [ ] empty, and empty for a new person
- [ ] loading (a skeleton shaped like the content) and error (the existing error page)
- [ ] long text: an 80-character title, a 60-character place, the longest value of each new field, an Arabic title
- [ ] no photo
- [ ] signed out, half set up, suspended
- [ ] free and paid, and for paid: open and short, at its number, confirmed, not happening, payments off
- [ ] dark mode
- [ ] 320 px with no sideways scroll of the page
- [ ] keyboard only, with a visible focus ring on every control

## Accessibility that must survive

Work already done that a restyle can undo without anyone noticing:

1. **Focus rings.** The global `:focus-visible` outline (3 px, `info`) and the `outline-solid` classes in `buttonStyles` and `chipStyles`. `apps/web/src/lib/focus-ring.test.ts` reads every class list: keep it green and do not weaken it. A card whose title link covers it keeps `has-[a:focus-visible]:outline-3`.
2. **Announcements.** The `role="status"` lines in `join-panel.tsx` and `paid-panel.tsx`, the result count on Explore, and `components/swap-focus.ts`. The join section must exist once in the page: a second copy for the wide layout would announce twice and repeat ids.
3. **Touch targets.** 44 px for every control. The four tabs are 48 px. Strip days are at least 44 px wide (the strip scrolls under 360 px). Filter chips rise from 40 to 44 px.
4. **320 px.** The header's first row is 292 px. The agenda's content column is 228 px at 320 px: titles wrap, nothing is truncated to one line except the place in a `row` card. The summary box stacks under 360 px.
5. **Not colour alone.** The three strip marks differ in shape and each has words in the link and in the key. Today is marked by `aria-current="date"` and the word, not only by orange. A deadline line is bold as well as orange.
6. **Headings.** One h1 a page. On Home each day is an h2 whose accessible name is the full date. Plan titles are h3.
7. **Reduced motion.** Nothing animates but colour changes on buttons. The commit bar appears and hides without a transition.
8. **Forced colours.** Marks, chips and the note keep a border or an outline so they survive when backgrounds are removed.
9. **Right to left.** Use logical properties (`ps-`, `border-s`) for the rail and the timeline so an Arabic or Urdu page can mirror later. The Noto Naskh Arabic fallback stays in both font stacks.
10. **The axe run.** Home, a free event page, a paid event page and the after-joining page are each checked at 320 px and in dark, in the new `e2e/a11y-<screen>.spec.ts` files named above. The existing `e2e/a11y.spec.ts` stays green. Do not add to `e2e/support/axe-allowlist.ts` to get a pass.

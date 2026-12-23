# Design system: looking made by people, not generated

*Last updated 2026-12-22. Status: **the look changed on 2026-12-22 and is being rebuilt**. This page describes the look chosen in [ADR 0062](../adr/0062-your-week-and-plain-look.md) (a plain, warm page with one type family, and Trailhead's map). Until the first pull request of [your-week-build-plan.md](your-week-build-plan.md) merges, the code still carries the Corkboard look of [ADR 0028](../adr/0028-corkboard-visual-direction.md), which 0062 supersedes. Library choices are recorded in [ADR 0009](../adr/0009-ui-foundation.md) and do not change. Check each library's licence and current version when adding it.*

There's no designer, so the design system has to do the work. It must stop Outpost from looking like every AI-generated app and match the brand: warm, daylight, community centre, not nightclub ([brand-and-differentiation.md](../product/brand-and-differentiation.md)).

## 1. The "AI-built" tells to avoid

| Area | Tell | Outpost instead |
|---|---|---|
| Copy | Em dashes (—) everywhere; "seamless", "elevate", "unlock", "empower", "effortless", "delve", "journey", "Whether you're X or Y"; everything in threes; emoji section headers (✨ 🚀) | Short, plain sentences. Periods and commas. Specific nouns ("Thursday skate at Max Bell", not "curated experiences"). Enforced by a linter (section 4). |
| Type | Inter or Geist on everything, one weight, centred hero text | One face built for low-vision readers, set heavy and slightly tight for headings; a real type scale; left-aligned content |
| Colour | Indigo-to-purple gradients, gradient text, slate-grey shadcn defaults, glowing dark mode | Sand, paper and ink with one marker-green accent and burnt orange for time; flat colour; a warm, dim dark mode |
| Components | Stock shadcn/ui look (rounded-lg cards, slate borders, the same Button); glassmorphism; 3-card feature grids with an icon each | Own component styling on unstyled primitives; varied layouts; real content density |
| Icons | Lucide at default stroke; emoji used as icons (the current demo does this) | One consistent icon family with a filled/duotone weight that matches the rounded brand |
| Imagery | unDraw / "Corporate Memphis" people with purple skin; 3D blobs; AI-generated photos | Real photos of real Calgary events (host and recap uploads); a small custom illustration set |
| Motion | Nothing, or everything fading in on scroll | A few purposeful moments: commit, "it's happening!", the confetti-free success state |
| Structure | Hero with two buttons → logos strip → features → testimonials → CTA | A layout built around the product's own objects (events, people, communities) |

## 2. Recommended libraries

### Primitives (behaviour and accessibility, no look)

| Platform | Library | Why |
|---|---|---|
| Web | **React Aria Components** (Adobe) | Unstyled, best-in-class accessibility, and **built-in internationalization including right-to-left** (Arabic, Urdu), which matters for the identity-community languages. It looks like nothing until we style it, so no default look leaks through. |
| Web (alternative) | **Radix Primitives** / **Base UI** | Also unstyled. Radix is what shadcn wraps. Use it if a React Aria component is missing. |
| Mobile | **@rn-primitives** (Radix-style primitives for React Native) + **NativeWind** | Same idea on native: accessible behaviour, our styling |
| Mobile gestures and sheets | **react-native-reanimated**, **react-native-gesture-handler**, **@gorhom/bottom-sheet** | The standard for native-feeling motion and bottom sheets |

**Why not shadcn/ui (or React Native Reusables, its mobile port) as-is?** It's the default output of v0, Lovable and most AI coding tools, so its stock look *is* the "AI look". It's fine to borrow a component's code, but never ship its default theme.

### Styling and tokens

| Tool | Use |
|---|---|
| **Style Dictionary** (Amazon, open source) | Single source of design tokens (colour, type, spacing, radius, shadow, motion). Generates the Tailwind theme (web), the NativeWind theme (mobile) and CSS variables. Lives in `packages/design-tokens`. |
| **Tailwind CSS v4** + **NativeWind** | Styling on web and mobile from the same tokens |
| **Adobe Leonardo** (open source) or **Radix Colors** method | Generate further steps for a colour scale in **OKLCH** when a new role needs one. Every pairing in use is checked by `packages/design-tokens/test/contrast.test.mjs`, light and dark. |
| **tailwind-variants** or **cva** | Component variants (size, tone) defined once, so components stay consistent |

### Type (fonts are free and open-licence)

Recorded in [ADR 0062](../adr/0062-your-week-and-plain-look.md) (as of 2026-12-22; Shantell Sans, the heading face of ADR 0028, is removed):

| Use | Face | Rule |
|---|---|---|
| Everything: headings, body, labels, buttons, chips | **Atkinson Hyperlegible Next** | Designed for low-vision readers. The "Next" version, for its 500 and 600 weights. Headings are weight 700 with letter spacing -0.015em and a line height of 1.1 to 1.2. The scale is in [your-week-build-plan.md](your-week-build-plan.md#type). |
| Arabic and Urdu text | **Noto Naskh Arabic** | A fallback in the stack; the web loads it only when a page shows Arabic script. Native apps use the system Arabic font. |
| Wordmark | **Outfit** 600 | The logo only. |

- **Avoid Inter and Geist:** they're the AI-default faces.
- All three are SIL Open Font License 1.1. Host them yourself via `next/font` and `expo-font` (`apps/web/src/app/fonts.ts`, `apps/mobile/src/lib/fonts.ts`).

### Icons

| Library | Why |
|---|---|
| **Phosphor Icons** (`@phosphor-icons/react`, `phosphor-react-native`) | Six weights including **fill and duotone**, which suit the rounded, warm brand. Web and native packages share one set. Replace every emoji used as an icon in the current demo. |
| Alternatives | Tabler Icons, Iconoir. Avoid Lucide at its defaults. |

### Motion and delight

| Tool | Use |
|---|---|
| **Motion** (formerly Framer Motion) | Web micro-interactions and layout transitions |
| **Reanimated** + **Moti** | Mobile equivalents |
| **Rive** (open-source runtimes) | A few bespoke animations: the signpost swinging on "It's happening!", the progress bar filling as people commit. One or two memorable moments do more than dozens of generic fades. |
| **expo-haptics** | A light tap on commit, a success haptic on confirmation |

### Images, maps and illustration

| Tool | Use |
|---|---|
| **expo-image** + **ThumbHash** | Fast images with soft coloured placeholders, not grey boxes |
| **MapLibre GL** (`maplibre-gl` on web, `@maplibre/maplibre-react-native` later) + **Protomaps** tiles (PMTiles on S3 + CloudFront, [ADR 0024](../adr/0024-self-hosted-map-tiles.md)) | Trailhead's **warm topo map style** instead of stock Google Maps: colours in `tokens/map.json`, style built by `packages/design-tokens/map/style.mjs`. Event pins use the `brand` red. Keep Google Places for venue search. |
| **Open Peeps** (CC0) as a starting point only | If illustrations are needed, recolour and adapt; don't use unDraw or Humaaans as-is. Photos of real events come first. |

### Quality control without a designer

| Tool | Use |
|---|---|
| **Storybook** | Every component and key screen in every state (empty, loading, full, error, long text, Arabic RTL). Also used in Taggr. |
| **Playwright visual snapshots** | Screenshot tests catch visual regressions (the Taggr lesson: always do a side-by-side screenshot pass) |
| **axe-core** (`@axe-core/playwright`) + **eslint-plugin-jsx-a11y** | Accessibility checks in CI |
| **Penpot** (open-source design tool) | Sketch screens and flows before coding, and keep a living UI kit alongside the tokens |

## 3. Brand rules that stop the generic look

*Rules 1 to 3 and 7 to 10 were rewritten on 2026-12-22 for [ADR 0062](../adr/0062-your-week-and-plain-look.md). They describe the target; [your-week-build-plan.md](your-week-build-plan.md) says which pull request brings each into the code.*

1. **Content-first layouts.** The plan card is the hero element: photo with who is hosting, when and where, the title, "6 of 8 in", friends' faces. A plan with no photo shows its start time large instead, never a stock picture. Build screens around the card.
2. **Warm neutrals, never grey.** Sand (`#F4EADA`) behind, paper (`#FFFDF6`) cards, white for the header and inputs, ink and moss-grey text. Never slate.
3. **Green acts, orange tells the time.** Marker green is for the primary action on a screen. Burnt orange (`signal`) is only for time: when a plan starts, today, a go/no-go deadline, the tab you are on. The logo's red is the logo's and the map pins'; errors use `danger`. Everything else stays calm.
4. **Real density.** Show useful information (times, distance, who's going) rather than airy marketing whitespace.
5. **Vary the rhythm.** Not every section is a centred heading plus a card grid.
6. **Real content in every mockup and story.** Calgary venues, real-sounding community names, varied name lengths. Lorem ipsum hides layout problems.
7. **One hand-made touch: the note.** A pale yellow note, tilted 1.4 degrees, holds words a person wrote themselves (a host's note, what happens on arrival). At most two on a screen, never for a hint from Outpost, never on a control. Nothing else is tilted, taped or pinned.
8. **Use roles, never raw colours.** Classes like `bg-signal-surface` and `text-accent-pressed` switch for dark mode; the raw scales aren't Tailwind classes at all. A new pairing gets a line in the contrast test.
9. **Spots are a sentence.** "6 of 11 in", and while a paid plan is short, "Needs 2 more by Thu, 7:00 p.m." in orange. A plain meter may sit under it; there are no tear-off tabs. The count is guests: the host is never in it.
10. **Screens are built from a few plain pieces (web).** Use the pieces in `apps/web/src/components/board.tsx` rather than one-off panels: `PageTitle`, `SectionHeading`, `Paper` (a bordered card for anything with controls; tone `note` is a green hint panel, `slip` a quiet banner), `Note` (the yellow note of rule 7), and `chipStyles` for filters and tag links. Home is the next seven days: `WeekStrip` and one section per day. The event page tells the money and the day as one ordered list, "What happens, in order", with Count me in always in reach. Inputs, radios and secondary buttons use `border-strong`, never `border`, so their edge passes 3:1.
11. **Never show what the product does not know.** No distance, no "others are coming alone too", no availability of friends, unless the data is there. A line with no value is left out.

## 4. Copy and voice enforcement

- **Vale** (open-source prose linter) runs in CI on every locale file (`packages/i18n/locales/*.json`, extracted to text) and on marketing pages, using an **Outpost style package** that:
  - **bans em dashes** (—) and en dashes used as em dashes in UI copy;
  - bans or warns on AI-typical words: *seamless, elevate, unlock, empower, effortless, delve, journey, curated, game-changer, revolutionize, supercharge, leverage, robust, cutting-edge*;
  - flags "Whether you're … or …", exclamation-mark overuse and emoji in headings;
  - enforces sentence case for buttons and headings.
- A plain **CI check** (a few lines of script, or an ESLint rule for JSX string literals) fails the build if `—` appears in any user-facing string. This is the cheapest guard.
- A **voice guide** lives in [brand-and-differentiation.md](../product/brand-and-differentiation.md#tone-examples). Every new screen's copy is checked against its "instead of / say" table.
- Apply the same rules to docs that become public (landing page, App Store listing, emails).

## 5. Process

1. Build the **tokens** (Style Dictionary) and a **Storybook** with the event card, community card, person chip, commit button and progress bar before any full screen.
2. Try type and colour on those components; decide on screen. (Done twice: ADR 0028 on 2026-12-11, then ADR 0062 on 2026-12-22.)
3. Build screens from the components, using real Calgary content.
4. Before merging any UI work: a screenshot pass (light, dark, mobile, RTL), the axe check and the Vale check.
5. Once a month, compare screenshots against competitors and ask: *would anyone guess this was AI-generated?* Fix the worst offender.

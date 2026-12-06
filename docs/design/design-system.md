# Design system: looking made by people, not generated

*Last updated 2026-09-29. Status: **recommended toolkit, not built**. Library choices are recorded in [ADR 0009](../adr/0009-ui-foundation.md). Check each library's licence and current version when adding it.*

There's no designer, so the design system has to do the work. It must stop Outpost from looking like every AI-generated app and match the brand: warm, daylight, community centre, not nightclub ([brand-and-differentiation.md](../product/brand-and-differentiation.md)).

## 1. The "AI-built" tells to avoid

| Area | Tell | Outpost instead |
|---|---|---|
| Copy | Em dashes (—) everywhere; "seamless", "elevate", "unlock", "empower", "effortless", "delve", "journey", "Whether you're X or Y"; everything in threes; emoji section headers (✨ 🚀) | Short, plain sentences. Periods and commas. Specific nouns ("Thursday skate at Max Bell", not "curated experiences"). Enforced by a linter (section 4). |
| Type | Inter or Geist on everything, one weight, centred hero text | A distinct display face with a readable body face, a real type scale, left-aligned content |
| Colour | Indigo-to-purple gradients, gradient text, slate-grey shadcn defaults, glowing dark mode | The peach/ember palette on warm off-white; flat colour; gradients only in the logo |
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
| **Adobe Leonardo** (open source) or **Radix Colors** method | Generate 12-step colour scales for peach, ember, sand and neutrals in **OKLCH**, with guaranteed WCAG contrast for text on each step. Keeps the palette consistent without a designer eyeballing hex codes. |
| **tailwind-variants** or **cva** | Component variants (size, tone) defined once, so components stay consistent |

### Type (fonts are free and open-licence)

- **Avoid Inter and Geist:** they're the AI-default faces.
- Keep **Outfit** for the logo wordmark. Test two heading candidates against it:
  - **Fraunces**: a soft, warm serif, reads "human and local";
  - **Bricolage Grotesque**: a friendly grotesque with character.
- Body copy: **DM Sans** (already chosen), or **Figtree** for slightly more warmth.
- Pick by setting a real event card and event page in each pairing and choosing on screen, not in the abstract.
- Sources: Google Fonts, Fontshare (free commercial licence; check each font). Host them yourself via `next/font` and `expo-font`.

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
| **MapLibre GL** (`react-map-gl/maplibre` on web, `@maplibre/maplibre-react-native`) + **Protomaps** tiles (PMTiles on S3 + CloudFront) | A **custom warm map style** in brand colours instead of stock Google Maps. It's a big visual differentiator, and self-hosting the tiles on AWS is a nice architecture piece. Keep Google Places for venue search. |
| **Open Peeps** (CC0) as a starting point only | If illustrations are needed, recolour and adapt; don't use unDraw or Humaaans as-is. Photos of real events come first. |

### Quality control without a designer

| Tool | Use |
|---|---|
| **Storybook** | Every component and key screen in every state (empty, loading, full, error, long text, Arabic RTL). Also used in Taggr. |
| **Playwright visual snapshots** | Screenshot tests catch visual regressions (the Taggr lesson: always do a side-by-side screenshot pass) |
| **axe-core** (`@axe-core/playwright`) + **eslint-plugin-jsx-a11y** | Accessibility checks in CI |
| **Penpot** (open-source design tool) | Sketch screens and flows before coding, and keep a living UI kit alongside the tokens |

## 3. Brand rules that stop the generic look

1. **Content-first layouts.** The event card is the hero element: photo, date block, place, "6 of 8 in", friends' faces. Design it first, perfect it, and build screens around it.
2. **Warm neutrals, never grey.** Backgrounds, borders and muted text are tinted toward sand and brown (`#FFF8F4`, `#F2E8DE`), never slate.
3. **One accent at a time.** Ember is for the primary action on a screen. Everything else stays calm.
4. **Real density.** Show useful information (times, distance, who's going) rather than airy marketing whitespace.
5. **Vary the rhythm.** Not every section is a centred heading plus a card grid.
6. **Real content in every mockup and story.** Calgary venues, real-sounding community names, varied name lengths. Lorem ipsum hides layout problems.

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
2. Try the two type pairings and the colour scales on those components; decide on screen.
3. Build screens from the components, using real Calgary content.
4. Before merging any UI work: a screenshot pass (light, dark, mobile, RTL), the axe check and the Vale check.
5. Once a month, compare screenshots against competitors and ask: *would anyone guess this was AI-generated?* Fix the worst offender.

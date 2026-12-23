# ADR 0028: Corkboard visual direction, with Trailhead's map

- **Status:** Superseded by [ADR 0062](0062-your-week-and-plain-look.md) on 2026-12-22. The map style (Trailhead's warm topo) carries over into 0062; the rest of the look is replaced.
- **Date:** 2026-12-11 (chosen by Fahad on 2026-12-11)
- **Related:** [directions-2026-12.md](../design/directions-2026-12.md), [design-system.md](../design/design-system.md), [ADR 0009](0009-ui-foundation.md) (UI foundation, unchanged), [ADR 0024](0024-self-hosted-map-tiles.md) (map tiles)

## Context

Fahad felt the first look (peach and ember on warm off-white, Bricolage Grotesque and DM Sans) still read as AI-made. [directions-2026-12.md](../design/directions-2026-12.md) set out four directions and recommended **Corkboard, with Trailhead's map**. Fahad chose that recommendation on 2026-12-11.

The doc named two risks: hand-made touches turn twee if overused, and Shantell Sans had to be checked at small sizes and with Arabic and Urdu text.

## Decision

**The look is a community noticeboard.** Plans are paper cards pinned to cork; spots are tear-off tabs.

- **Palette** (`packages/design-tokens/tokens/color.json`): cork `#E7D7BD` canvas, paper `#FFFDF6` cards, ink `#2B2620` text, pencil `#5E5348` secondary text, marker green `#2E6B3C` for the one primary action, push pin red `#B83A2A` for pins only (errors keep their own `danger` red), highlighter `#FFE978` and pale highlighter `#FFF4BF` for the date note. Links and focus rings move to Bow blue `#23557D`, because the old sky blue was 4.09:1 on cork. "Confirmed" green darkens to `#245F3B` for the same reason.
- **Roles, not scales.** Only role colours reach Tailwind (`bg-canvas`, `text-accent-pressed`, `bg-note`, ...). The raw scales (`cork-200`, `marker-600`) are not Tailwind classes, so nothing can bypass dark mode. Mobile's `colors` object also exposes roles only. New roles: `border-strong`, `accent-surface`, `note`, `highlight`/`on-highlight`, `inverse`/`on-inverse`, `pin`, `tape`.
- **Dark mode on the web.** A full dark role set ("cork at night") lives in `dark.role`. The generated Tailwind CSS switches to it on `prefers-color-scheme: dark`, and `data-theme="light"` or `"dark"` on any element forces one (Storybook uses this for its theme toolbar). The contrast test runs every pair against both sets and fails if a dark role is missing. The Expo app stays light-only for now (`userInterfaceStyle: 'light'`), because its styles are built once at import time; dark mode there is a follow-up.
- **Type.** Shantell Sans for headings **at 18px and up only**. Atkinson Hyperlegible Next for body text, labels, buttons and everything smaller. Outfit stays for the wordmark. All three are SIL Open Font License 1.1 (checked in the `@expo-google-fonts` packages' licence files). The "Next" version (2024) rather than the 2019 Atkinson Hyperlegible, because the original has only 400 and 700 weights and the UI uses 500 and 600.
- **Arabic and Urdu.** Neither Shantell Sans nor Atkinson Hyperlegible Next has Arabic script. Both font stacks fall back to **Noto Naskh Arabic**, which the web loads without preloading, so Latin-only pages never download it. Naskh, not Nastaliq, for Urdu too: Nastaliq's tall line height breaks the card layout, and Naskh is widely read in Urdu UI. On iOS and Android the system's Arabic font is used per glyph.
- **Guard rails for the hand-made touches.**
  - Tilt (`rotate.card-1` to `card-4`, -1.5deg to 1.5deg), tape and pins go on **cards only**: event cards, community cards, photos. Never on text blocks, controls, or panels that hold controls (the join panel, forms, the event page's detail panel).
  - Tilt is chosen by a hash of the card's link, so a card is the same on the server and in the browser and between visits.
  - Under `prefers-reduced-motion: reduce` cards stay straight and still, and the tear-off becomes a plain state change.
  - Buttons are plain: marker green, `rounded-md`, a flat 2px shadow that disappears when pressed.
- **Shape and depth.** Cards use `radius.hand` (slightly uneven corners, written as four lengths so React Native can read them) and `shadow.card`, a flat 2px offset with no blur. The page background is a fine cork speckle drawn in the `border` role, close enough to the canvas that the text pairs still hold.
- **Spots are tear-off tabs** for events of up to 12 spots: a taken spot leaves a stub, and a full flyer has no tabs left. Bigger events keep a bar. The ARIA meter and the plain copy ("6 of 8 in") are unchanged. **Count me in** tears the next tab off while the join is on its way, with a short vibration where the browser or phone supports it. If the join fails the tab comes back. The paper sound from the directions doc is not built: there is no licensed sound file yet.
- **Map: Trailhead's warm topo style.** `tokens/map.json` holds Trailhead's colours (topo paper, Bow blue water, park greens, prairie gold highways, forest labels) as overrides of the Protomaps `light` flavor. The token build writes `dist/map-flavor.json`. `packages/design-tokens/map/style.mjs` builds the MapLibre style from it with `@protomaps/basemaps` and the same `pmtiles://` source, glyphs and sprite layout as [ADR 0024](0024-self-hosted-map-tiles.md), and `scripts/maps/publish-calgary-tiles.sh` now uses it. A test validates the style against the MapLibre style spec. Pins on the map are push pins in `pin` red. With no `NEXT_PUBLIC_MAP_STYLE_URL`, Explore keeps grouping events by quadrant.

## Consequences

- Every text and background pair the UI uses is listed in `packages/design-tokens/test/contrast.test.mjs` and checked in light and dark. Adding a role pairing means adding a line there.
- Some colours can't be read from tokens at build time: the Expo splash and notification colours in `app.config.ts`. A mobile test checks they match the tokens.
- The map style is generated at publish time, so a colour change needs `publish-calgary-tiles.sh` to run again (no new tile extract is needed: the style and the extract are separate files).
- MapLibre needs `worker-src blob:` and the tiles CDN in `connect-src` once the web app sends a Content Security Policy.
- Expo needs a new development build for the new font files. Nothing else native changed.

## Alternatives

- **Poster Wall, Game Day, Trailhead in full.** Described and compared in [directions-2026-12.md](../design/directions-2026-12.md). Not chosen.
- **Shantell Sans for body text as well.** At 12px and 14px it is noticeably busier than Atkinson Hyperlegible Next (the `Foundations/Type` story in Storybook shows both). Limiting it to 18px and up keeps the personality where it reads well.
- **Keeping the raw colour scales in Tailwind.** Shorter class names in a few places, but a raw colour never changes in dark mode, and the first migration found 40-odd places that would have broken silently.
- **A hand-written map style JSON.** Every Protomaps layer would have to be maintained by hand; overriding the flavor keeps upstream fixes.

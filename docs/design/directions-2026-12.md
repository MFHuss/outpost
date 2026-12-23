# Visual directions, December 2026

*Written 2026-12-06. Status: **decided 2026-12-11**: Fahad chose the recommendation, Corkboard with Trailhead's map. See [ADR 0028](../adr/0028-corkboard-visual-direction.md) for what was built and how the risks below were handled. **Superseded 2026-12-22:** the Corkboard look was replaced by a plain look with one type family ([ADR 0062](../adr/0062-your-week-and-plain-look.md)); Trailhead's map stays. This page is kept as the record of the December choice.*

## Why

Fahad feels the current look (peach and ember on warm off-white, Bricolage Grotesque and DM Sans, see [design-system.md](design-system.md)) still reads as AI-made. This doc sets out four different directions, each with its own point of view, so he can pick one on screen. Each was mocked up as the same three phone screens (Home feed, the event page with Count me in, Explore) using the same Calgary plans: a Saturday skate at Bowness Park lagoon, board games in Kensington, a winter run on the Bow pathway, a vinyl swap in Inglewood, a chinook walk on Nose Hill.

A private comparison page with all twelve screens side by side, the palettes and the contrast ratios exists in Fahad's Claude artifacts ("Outpost visual directions, December 2026"). It is not linked here because the repository is public.

All four directions keep the hard rules: no em dashes, none of the banned words, no emoji as icons, no Inter or Geist, no purple gradients, no stock component theme. All fonts below are free under the SIL Open Font License on Google Fonts (**UNVERIFIED** for each family's current licence; check before adding). Every text pairing listed was checked against WCAG 2.2 AA (4.5:1 for body text) with the same formula as `packages/design-tokens/test/contrast.test.mjs`.

## 1. Poster Wall (warm editorial, risograph zine)

**Point of view.** A risograph zine you pick up at a café. Every plan is set like a gig poster, so a Thursday board game night feels as worth leaving the house for as a concert. Editorial type and two-colour print read as made by local people with taste, and a numbered weekly "issue" gives a reason to check back.

- **Type:** Instrument Serif for headlines (italic masthead), Work Sans for body and UI.
- **Palette:** paper `#F4EEE3`, ink `#1E1B18` (14.8:1 on paper), muted `#5A5048` (6.8:1), riso red `#C8321F` (4.6:1 on paper; white on it 5.3:1), riso blue `#2A47A0` (7.3:1; white on it 8.4:1), marigold `#F2C230` (fill only; ink on it 10.2:1).
- **Shape and texture:** square corners, 2px ink rules, numbered lists, halftone dots on colour blocks.
- **Photos and illustration:** every photo is rendered as a blue/red duotone so mixed phone photos look like one printed set. Simple two-colour cut-paper illustrations.
- **Motion:** paper slides; Count me in stamps a red mark (120 ms press, light haptic). Nothing fades on scroll.
- **Spots:** 12 boxes, filled in ink as people join.

**Token changes.** `color`: replace `peach`/`ember` with `paper`, `ink`, `riso-red`, `riso-blue`, `marigold` scales; `role.accent` becomes riso red, `role.info` riso blue. `font.heading` becomes Instrument Serif, `font.body` Work Sans. `radius.sm` to `xl` drop to `0` (keep `pill` for avatars). New `texture.halftone` token (dot size and spacing) and a `duotone` pair for image processing. `shadow.card` removed (rules instead of shadows).

## 2. Game Day (bold, sporty, high contrast)

**Point of view.** Rec league energy. Plans read like fixtures and the spots count reads like a scoreboard, which turns "will enough people come" into a small race to fill the roster. It fits the runs and pickup games behind a lot of Calgary meetups, and the dark, high-contrast screen stays readable outside in winter glare.

- **Type:** Anton for headlines and numbers (capitals by CSS only; copy stays sentence case), Barlow for body, Barlow Condensed for labels.
- **Palette:** night `#121412`, bench `#24272A`, chalk `#F3F1EA` (16.4:1 on night), muted `#A8A79E` (7.7:1 on night, 6.2:1 on bench), lime `#D4FF3D` (primary fill; night text on it 16:1), flare `#FF5B1F` (6.0:1 on night, 4.8:1 on bench).
- **Shape and texture:** skewed chips, clipped corners, segmented bars, faint pitch stripes.
- **Photos and illustration:** high-contrast black and white with a lime edge; people get jersey-style numbers. No illustration.
- **Motion:** snappy 150 ms; the count flips like a scoreboard digit; the last open spot pulses once.
- **Spots:** big "07 / 12" plus a 12-segment skewed bar.

**Token changes.** Dark-first: `role.canvas` night, `role.surface` bench, `role.text` chalk, `role.accent` lime and `role.on-accent` night (the contrast test's `on-accent` on `accent` pair still passes). New `color.flare`. A light theme would need a second role set. `font.heading` Anton, `font.body` Barlow, new `font.label` Barlow Condensed. `radius` mostly `0`; new `shape.skew` (`-10deg`). Brand change is the largest of the four: it moves Outpost away from "community centre, not nightclub".

## 3. Corkboard (soft, local noticeboard, hand-made)

**Point of view.** The community centre noticeboard, where anyone can pin up a plan. Pins, tape and a slight tilt say a neighbour made this, which lowers the bar to both hosting and showing up. Tear-off tabs are the spots: a full flyer has no tabs left, which everyone already understands.

- **Type:** Shantell Sans for headings and notes (informal, marker-like, still legible), Atkinson Hyperlegible for body (designed for low-vision readers).
- **Palette:** cork `#E7D7BD` (ink 10.6:1, pencil 5.3:1), paper `#FFFDF6`, ink `#2B2620` (14.7:1 on paper), pencil `#5E5348` (7.4:1), marker green `#2E6B3C` (primary; 6.3:1 on paper, white on it 6.4:1), pin red `#B83A2A` (5.6:1), highlighter `#FFE978` (fill; ink 12.3:1).
- **Shape and texture:** paper cards turned up to ±1.5°, push pins, washi tape, highlighter marks, slightly uneven radii; fine cork speckle behind.
- **Photos and illustration:** polaroids with a handwritten caption; a small in-house set of marker doodles.
- **Motion:** cards settle with a small wobble; Count me in tears off a tab with a paper sound and haptic. Reduced motion keeps cards straight and still.
- **Spots:** tear-off tabs, taken ones faded.

**Token changes.** Closest to today. `color.sand` becomes the cork/paper/ink/pencil neutrals (already warm); `role.canvas` cork, `role.surface` paper; `role.accent` moves from ember to marker green, `role.danger` stays separate from pin red. Add `color.highlighter` and `color.pin`. `font.heading` Shantell Sans, `font.body` Atkinson Hyperlegible; Outfit stays for the wordmark only if it sits well beside Shantell. New `rotate.card` tokens (`-1.5deg` to `1.5deg`) and irregular `radius.hand` values. `shadow.card` becomes a flat 2px offset.

## 4. Trailhead (map-led, outdoor)

**Point of view.** Wayfinding signs and a warm topo map. Home opens on where things are, so the first thing you see is that plans are close: 7.4 km to the lagoon, 18 minutes. It ties Outpost to Calgary's geography (the Bow, the Elbow, Nose Hill) and makes showing up feel like a short trip, not a commitment to strangers.

- **Type:** Overpass (based on the Highway Gothic road-sign lettering) for headings and body, Overpass Mono for times and distances.
- **Palette:** topo `#EDEFE4`, forest `#18352A` (11.4:1 on topo), lichen `#4F5E52` (5.9:1), Bow blue `#1A6386` (5.7:1, links), trail orange `#B5491A` (primary; 4.6:1 on topo, white on it 5.3:1), prairie gold `#E3A82B` (pins and signs; forest on it 6.3:1).
- **Shape and texture:** signpost arrows, teardrop pins, 12px rounded sheets over the map; contour lines as texture.
- **Photos and illustration:** photos with soft 12px corners; the custom map is the illustration. This leans on the MapLibre plus Protomaps plan already in design-system.md, styled in these colours.
- **Motion:** pins drop with a small bounce, the route line draws from you to the plan, the map eases to a pin when a card is tapped.
- **Spots:** a plain progress bar under the friends' names.

**Token changes.** New `color.topo`, `forest`, `lichen`, `bow`, `trail`, `gold` scales; `role.accent` trail orange, `role.info` Bow blue. `font.heading` and `font.body` both Overpass, new `font.mono` Overpass Mono. Radius stays near today's `md`/`lg`. New `map.*` tokens (water, park, contour, road, label) exported to the MapLibre style JSON, which Style Dictionary can generate as another platform.

## Recommendation

**Corkboard, with Trailhead's map.** Corkboard is the warmest direction and the furthest from the AI look, and its tear-off tabs give Outpost a signature commit moment no other event app has. It keeps the warm, daylight brand from brand-and-differentiation.md, so the token work is mostly a remix of today's sand scale plus a new accent and fonts. Trailhead's custom map fits it well (both are paper-and-place ideas) and should be used for Explore and event locations whichever direction wins.

Poster Wall is a strong second if Fahad wants Outpost to feel more like a city guide. Game Day has the most energy but narrows the brand toward sport and means a dark-first redesign.

Risks with Corkboard: hand-made touches turn twee if overused (keep tilt and tape to cards, never to text or controls), and Shantell Sans needs checking at small sizes and in Arabic/Urdu fallbacks.

## Next steps

1. Fahad picks a direction (or a mix).
2. Set the event card and event page in it in Storybook and check them on a real phone, light and dark.
3. Write an ADR for the chosen direction, then change `packages/design-tokens` and extend the contrast test with the new pairs.
4. Update [design-system.md](design-system.md) (fonts, palette, rules) to match.

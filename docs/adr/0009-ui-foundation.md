# ADR 0009: UI foundation: unstyled primitives, shared tokens, enforced copy rules

- **Status:** Accepted
- **Date:** 2026-09-29

## Context

There's no designer. The product must look deliberate and human, not like typical AI-generated apps (stock shadcn/ui, Inter, purple gradients, emoji icons, em-dash-heavy copy). It also needs strong accessibility and right-to-left support for the language communities it serves ([identity-communities.md](../product/identity-communities.md)).

## Decision

- **Primitives:** **React Aria Components** on web (Radix / Base UI as a fallback); **@rn-primitives** + NativeWind on mobile. No component library's default theme ships.
- **Tokens:** **Style Dictionary** in `packages/design-tokens` generates the Tailwind v4 and NativeWind themes. Colour scales are built in OKLCH with contrast checks (Adobe Leonardo / the Radix Colors method).
- **Icons:** **Phosphor** on web and mobile. No emoji as icons.
- **Type:** avoid Inter and Geist. Outfit stays for the wordmark; the heading and body pairing is chosen on screen from the candidates in [design-system.md](../design/design-system.md).
- **Motion:** Motion (web), Reanimated + Moti (mobile), Rive for one or two signature moments.
- **Maps:** MapLibre with a custom brand style on Protomaps tiles hosted on S3 + CloudFront; Google Places for search only.
- **Quality gates in CI:**
  - Storybook plus Playwright visual snapshots;
  - axe-core;
  - **Vale** with an Outpost style package;
  - a hard check that fails on em dashes in user-facing strings.

## Consequences

- More upfront styling work than dropping in shadcn/ui, in exchange for a look that is recognizably Outpost.
- React Aria's i18n and RTL support covers the language-community use case with no extra work.
- Self-hosted map tiles add an S3/CloudFront component (little cost; a good architecture example) and remove per-load map fees.

## Alternatives considered

- **shadcn/ui or React Native Reusables with light theming:** fastest, but its default look is the look we're avoiding. Components may still be borrowed as code.
- **Tamagui / gluestack UI:** capable cross-platform kits, but they come with their own default look and extra complexity.
- **Material / MUI:** strongly recognizable Google look; wrong for the brand.

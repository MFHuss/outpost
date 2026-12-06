# ADR 0002: Client stack for web + iOS + Android

- **Status:** Accepted
- **Date:** 2026-09-29

## Context

Outpost ships on web, iOS and Android. The web matters more than usual because the **shared event link must work without installing the app**. That means server rendering and link previews (Open Graph images) for WhatsApp and iMessage, plus good SEO for public events. The founder wants industry-standard tools and a single language.

## Decision

- **Monorepo:** Turborepo + pnpm workspaces, TypeScript in strict mode.
- **Web:** **Next.js (App Router)** on Vercel. It covers marketing pages, public event pages (server-rendered, with dynamic OG images), the web join and checkout flow, the logged-in web app and the venue dashboard.
- **Mobile:** **Expo (React Native)** with Expo Router, the React Native team's recommended framework. **EAS Build** produces store builds, **EAS Submit** uploads them and **EAS Update** ships over-the-air JS fixes.
- **Shared packages:**
  - `api-client`, generated from OpenAPI: types plus TanStack Query hooks;
  - `validation` (Zod);
  - `design-tokens`, feeding Tailwind (web) and NativeWind (mobile);
  - `config`.
- **UI components are written per platform** (web DOM vs native views) against the shared tokens. Business logic, data fetching and validation are shared; screens are not forced into one codebase.
- **Libraries:**
  - TanStack Query, Zustand, React Hook Form;
  - `@stripe/stripe-js` and `@stripe/stripe-react-native` (Apple Pay and Google Pay);
  - `expo-notifications`;
  - `react-native-maps`;
  - i18n via `i18next`.

## Consequences

- One language and one API client across all three platforms, with each platform still feeling native.
- Next.js and Expo each have their own routing. Deep links (`outpost.app/e/<id>`) must map to both: Universal Links on iOS, App Links on Android.
- Store rules: event tickets are physical-world services, so Stripe is allowed. Any **digital** purchase (such as a Pro subscription bought in the app) may require Apple and Google in-app billing. Keep Pro sign-up on the web at first.

## Alternatives considered

- **Expo for web too (one app, three targets):** less code, but weaker SSR, SEO and OG images for the share link, which is the core growth loop.
- **Flutter:** strong, but Dart splits the language from the TypeScript backend and web.
- **Native Swift + Kotlin:** three codebases; not viable for a solo founder.
- **Tamagui / Solito for shared UI:** adds complexity; revisit if the screens converge.

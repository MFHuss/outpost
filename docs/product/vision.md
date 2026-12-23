# Product vision

*Last updated 2026-09-29.*

## One line

**Find your community, then go with zero friction.**

Outpost helps you find communities and events you actually care about, on your terms, without pushing things at you. Once you've picked something, everything between "that looks fun" and showing up is removed: one tap to commit, nobody fronts money, you're charged only if it happens, and you can find the same people again next time.

**The vibe:** early Facebook (seeing what your friends are up to, finding your groups) plus Reddit (sticking with communities you like while discovering more), **but pointed at real life.** The unit of content is a plan, not a post, and success means you left the house. Full model: [social-model.md](social-model.md).

**North-star metric:** outings per active user per month. Time in the app is not a goal.

## Order of priorities

1. **Create and find events.** This is the core.
2. **Book vendors and venues directly** wherever an integration is possible. Where it isn't, fall back to a manual venue confirmation.
3. **The social layer:** friends' plans, communities and people you've met ([social-model.md](social-model.md)). **No in-app chat or posts.**

## Who it's for

Outpost is **not** a nightlife or party app. It is for ordinary people who want to do things with others:
- the pickup-hockey organizer who fronts the ice-time bill;
- the newcomer to Calgary who knows nobody;
- the friend group that can't get a cabin weekend past the group chat;
- the run club;
- parents who want a Saturday plan.

See [brand-and-differentiation.md](brand-and-differentiation.md).

**Launch is 18+ only** ([ADR 0007](../adr/0007-launch-scope.md)). Under-18 users will be brought in gradually, in stages, after launch.

## Discovery without pushing

Outpost helps people **find**; it doesn't **push**. These are product rules, not tuning knobs:

1. **Home is your people; Explore is discovery.** Home is chronological and limited to friends and the communities you follow. Discovering new things happens in Explore, which you go to (Reddit's "home vs popular"). Onboarding asks what you're into and your area, and that seeds Explore, not an engagement-maximizing algorithm.
2. **Communities are first-class.** A **Community** is a public, followable page for a host or group that runs recurring events: "YYC Board Game Night", "Bow River Run Club", "New to Calgary Brunch". Following one is how you "join" it. **Crews** stay private friend groups.
3. **The default order is simple and explainable:** nearby and soon, filtered by your interests. Every recommendation says why it's there ("Because you follow Bow River Run Club", "Matches: pottery").
4. **Notifications are about things you chose:**
   - events you've committed to;
   - new events from communities you follow;
   - a crew pitching an idea.

   **No recommendation push notifications by default.** Users can opt in to a weekly "What's on" digest.
5. **No infinite feed** and no engagement metrics shown to users (no follower counts, no likes). Browse sessions have an end: "That's everything this week near you."
6. **Search and filters come first:**
   - Filter by date, distance, price, interest and inclusion tags (beginner friendly, newcomers welcome, sober-friendly, family, accessible).
   - Browse by interest cluster (see [calgary-launch.md](calgary-launch.md)).

## Core loop

```
Host posts a plan ──► shares the link (WhatsApp, iMessage, IG) ──► friends open it on the web, no app needed
        ▲                                                                        │
        │                                                             commit (card saved)
        │                                                                        │
 "Save people you met"  ◄── event happens ◄── go/no-go time: charge everyone or release everyone
        │
        └──► Crews ──► "Pitch an idea" to a crew ──► becomes the next plan
```

The shared link that works **without installing the app** is the main growth channel. Every event page needs a proper preview card (Open Graph image, title, date, "4 of 8 in").

## Event mechanics (summary)

- **Min / max spots and a go/no-go time.** The event confirms when the minimum has committed by the go/no-go time, or it's called off and nobody pays. Full detail in [payments.md](../architecture/payments.md).
- **Free events** are a plain RSVP. They can still have a go/no-go time and minimum ("happens if 6 people are in").
- **Visibility:** Open / Approval required / Invite link only.
- **Verified-only** option for hosts who want it.
- **Venue options:** a public venue, an integrated vendor (booked automatically), or a custom location (address hidden until the event confirms).

## Social layer (no chat, no posts)

The full model (Home, Explore, Community pages, relationship types, privacy) is in **[social-model.md](social-model.md)**. In short:

| Feature | What it does |
|---|---|
| **Home: what your people are up to** | Chronological: friends' plans and new events from your communities, each with a one-tap "I'm in too". Ends with "You're all caught up." |
| **Communities** | Followable groups (like a subreddit or Facebook Group) with upcoming events, recaps, host announcements and "regulars". No comment threads. |
| **Explore** | Browse by interest, "Popular in Calgary this week", related communities, "2 friends go to this" |
| **Friends and met-at** | Save people you met at an event; mutual saves become friends |
| **Crews** | Private groups; re-invite in one tap |
| **Open to plans** | "Free Sat, down for food or climbing" |
| **Pitch an idea** | Propose a plan to a crew. It becomes an event once enough people are in. |
| **Hand-off buttons** | Message on WhatsApp / iMessage / Instagram. Conversations happen elsewhere by design. |

Privacy defaults (early-Facebook style):
- Friends see your plans (you can go "quietly" per event).
- Strangers see only your name, photo, interests and communities.
- Phone numbers are never shown.

## Trust and safety (launch)

- A first name is required. The full name and the profile photo are optional: nothing asks for a photo before someone joins an event (as built, 2026-12-23).
- **ID verification** through Stripe Identity. It's free for hosts and optional for attendees.
- Reporting and blocking on every profile and event.
- A tiered rating: a private "would go again" after each event, not public star ratings at launch.
- Events with strangers must be at a public venue until the event confirms.

## MVP scope (first build)

**In:**
- Web join flow via a shared link (works without an account until checkout).
- iOS and Android apps.
- Create an event, with min/max, go/no-go time, price and a venue picker.
- Commit → hold → charge payments. Payouts to the host.
- The manual venue connector.
- Friends and met-at, Crews, and **Communities** (follow, events, host announcements).
- **Home** (friends' plans + your communities, chronological) and **Explore** (by interest, popular this week, related communities). *Moved into the MVP 2026-09-29: it's the core of the vibe.*
- Push and email notifications (only for things the user chose).
- Discovery: interest onboarding, nearby / this week / by interest, inclusion-tag filters, and a "why you're seeing this" label.

**Out (later):**
- Automated vendor integrations beyond the first one.
- Pitch an idea and photo recaps (right after the MVP).
- "Only for" eligibility rules on identity events (need legal review first). *Identity and cultural "focused on" tags and community discovery are **in** the MVP; see [identity-communities.md](identity-communities.md).*
- Teen accounts.
- Virtual cards.
- WhatsApp Business API.
- Facebook sync.

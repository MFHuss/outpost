# Screen inventory

*Last updated 2026-12-22. Status: **planning list; most M1 to M4 screens are built** (which ones, and what is still missing, is tracked in [build-plan.md](../build-plan.md#progress)). The app structure, Home (2.1), the event page (4.1), "You're in" (4.5) and the create steps (5.1 to 5.6) were changed on 2026-12-22 by [ADR 0062](../adr/0062-your-week-and-plain-look.md); the rows below describe the target, and [your-week-build-plan.md](../design/your-week-build-plan.md) says what is built. Supersedes the 7-screen April demo. The data behind each screen is in [data-model.md](../architecture/data-model.md). Build order uses the milestones in [build-plan.md](../build-plan.md).*

**Legend:**
- **Platform:** 📱 mobile app, 🌐 web, or both.
- **M#:** the milestone that first needs the screen.
- **States** lists the variations each screen must be designed and tested for (Storybook stories).

**Web first (2026-09-29, [ADR 0010](../adr/0010-web-first-through-m3.md)):** the M# column says when a screen first ships **on the web**. Screens marked M2 or M3 reach the mobile app in M3b. Mobile-only items from those milestones (1.9, push messages) also move to M3b; email covers the gap. Sign-in codes are sent by email only ([ADR 0013](../adr/0013-sign-in-methods-at-launch.md)).

## App structure (mobile)

Bottom tabs: **Home · Explore · ＋ (Create) · Plans · You**. A notification bell sits in the Home and Explore headers.

- **Home** is your week: the plans you are in and your people's plans, each on its day.
- **Explore** is discovery.
- **Plans** is what you're going to or hosting.
- **You** is your profile, friends, crews and settings.

**The web (as of 2026-12-22, [ADR 0062](../adr/0062-your-week-and-plain-look.md)):** a top header on every width, with the wordmark, notifications, a "Make a plan" button and the person's avatar (which opens You), and four tabs: **Home · Explore · Plans · People**. People holds friends, crews and communities. There is no sidebar and no bottom tab bar. On a phone the tabs are icons with labels for screen readers; search is the first field on Explore. The mobile app keeps the bottom tabs above.

## 1. Onboarding and sign-in

| # | Screen | Platform | M# | Purpose | States |
|---|---|---|---|---|---|
| 1.1 | Welcome | 📱🌐 | M1 | Brand, "Find your people in Calgary", sign up / sign in | — |
| 1.2 | Sign up / sign in | 📱🌐 | M1 | Email code, Google, Apple ([ADR 0013](../adr/0013-sign-in-methods-at-launch.md)) | error, existing account |
| 1.3 | Verify code | 📱🌐 | M1 | Email one-time code | wrong code, resend, expired |
| 1.4 | Date of birth | 📱🌐 | M1 | 18+ gate | under 18: friendly "not yet" screen with an optional waitlist email |
| 1.5 | Name and photo | 📱🌐 | M1 | Display name and avatar (photo is optional) | camera / library, upload failed |
| 1.6 | Your area | 📱🌐 | M2 | Neighbourhood; location permission is optional | permission denied |
| 1.7 | What are you into? | 📱🌐 | M2 | Pick activity and life-stage interests (public) | none picked |
| 1.8 | Find your people (optional) | 📱🌐 | M4 | Private identity interests with a clear consent sentence ([identity-communities.md](identity-communities.md)) | skipped, consent shown |
| 1.9 | Notifications permission | 📱 | M2 | Explains that notifications only cover things you chose | denied |

## 2. Home ("Your week")

| # | Screen | Platform | M# | Purpose | States |
|---|---|---|---|---|---|
| 2.1 | Home, "Your week" | 📱🌐 | M4 | The next seven Calgary days: a strip of days, then each day with the plans you are in, go/no-go moments, and plans from friends and followed communities. Below the week: later plans, friends open to plans, community announcements. Chronological, and it ends ("That's your week"). Recap photos are on event pages, not here. | new person (up to three labelled plans from Explore and three communities, until they follow or join something), empty day, busy day, plan in progress, nothing this week but plans later, loading, offline |
| 2.2 | Open to plans editor | 📱🌐 | M4 | Set "Free Sat, down for food or climbing" and when it expires | active, expired |

## 3. Explore ("Find your people")

| # | Screen | Platform | M# | Purpose | States |
|---|---|---|---|---|---|
| 3.1 | Explore home | 📱🌐 | M2 | This weekend near you, interest clusters, popular this week, "Find your people" (culture, faith, language) | empty city (pre-launch honesty: "Here's everything on, and it's growing") |
| 3.2 | Search | 📱🌐 | M2 | Events, communities and people by name | no results, recent searches |
| 3.3 | Filters sheet | 📱🌐 | M2 | Date, distance, price, interests, inclusion tags, verified hosts | active filter count |
| 3.4 | Cluster / tag page | 📱🌐 | M2 | e.g. "Games and social", "Held in Punjabi" | few results |
| 3.5 | Map view | 📱🌐 | M2 | Events on the custom MapLibre map | clustered pins, location off |
| 3.6 | Related communities | 📱🌐 | M4 | "People in Bow River Run Club also go to …" | — |

## 4. Events (attendee side)

| # | Screen | Platform | M# | Purpose | States |
|---|---|---|---|---|---|
| 4.1 | **Event page** | 📱🌐 | M2 | The key screen: photo, when, title, host and community, the host's note, tags, a box with the all-in price, "6 of 11 in" (guests; the host is not counted) and "Needs 2 more by Thu, 7:00 p.m.", then "What happens, in order" (saying you're in, go/no-go, the meeting point, the day's steps), "Coming on your own?" with the host's arrival note, who's in (friends first), place and map, description, what leaving costs, recaps. Count me in stays in reach (a bar on a phone, a sticky card on a wide screen) | open, filling, confirmed, full + waitlist, not happening, cancelled, completed, approval required, only-for, location hidden, you're in, you're hosting, blocked user present, after the event: group chat link for people who attended ([ADR 0047](../adr/0047-links-first-messaging-integrations.md)) |
| 4.2 | Commit sheet | 📱🌐 | M3 | One-tap commit: saved card / Apple Pay / Google Pay; all-in price; "No charge unless it happens" | first card, 3-D Secure, card declined, free event (just "Count me in") |
| 4.3 | Eligibility confirmation | 📱🌐 | M4+ | "This event is for Muslim women. I confirm I'm eligible." (after legal review) | — |
| 4.4 | Request to join | 📱🌐 | M2 | Approval events: optional note to the host | sent, approved, declined |
| 4.5 | You're in | 📱🌐 | M2 | A page of its own after joining: the plan in your week, the hold or saved card, add to calendar, share, go quietly, what leaving costs. For a paid plan still short of its number it leads with "That makes 7. One more and it's on." and the share | paid vs free, short of the number vs enough, payment still being checked, beyond seven days. A request or a waitlist place stays on the event page |
| 4.6 | It's happening / not happening | 📱🌐 | M3 | Result at go/no-go (also sent as a push and email) | charged amount, released |
| 4.7 | Fix your card | 📱🌐 | M3 | A hold failed: update within 24 h | expired window → spot released |
| 4.8 | Waitlist offer | 📱🌐 | M3 | "A spot opened. Yours for 2 hours." | expired, taken |
| 4.9 | Cancel my spot | 📱🌐 | M3 | Shows the refund outcome before confirming | before go/no-go (free), after (policy applies) |
| 4.10 | Invite friends sheet | 📱🌐 | M4 | Pick friends or crews; hidden when the host disabled invites | daily cap reached, all invited |
| 4.11 | Share sheet | 📱🌐 | M2 | WhatsApp, Telegram, the system share sheet, copy link; preview of the link card. Community hosts also get "Share this week on WhatsApp" | — |
| 4.12 | Who's going | 📱🌐 | M2 | Attendee list, respecting visibility (quiet attendees counted, not named) | — |
| 4.13 | After the event | 📱🌐 | M4 | "Would you go again?", save people you met, add recap photos | skipped |
| 4.14 | Recap gallery / upload | 📱🌐 | M4+ | Photos from the host team and people who were there ([ADR 0050](../adr/0050-event-recap-photos.md)); add a photo (guests or community); "I'm in this photo" take-down with a confirm that says whether it comes down now or after review; uploader and host delete. API, web (#114) and mobile screens (#115) built 2026-12-16 | checking, rejected (too many pixels has its own message), held, removed (reason shown to the uploader), visible; adding closed or capped; take-down limit reached (points to Report) |

## 5. Hosting (create and manage)

**Order of the create form (as of 2026-12-22, [ADR 0062](../adr/0062-your-week-and-plain-look.md)):** it is one page that starts with the day: which day (a strip of the host's own week), what and where, how it goes, spots and money, who can join. Rows 5.1 to 5.6 list what it asks for, not its order. Three optional texts are new: a note in the host's own words (80 characters, public), what happens when people arrive (280 characters, shown only to people who can see the place), and how the day goes (up to six short lines, public).

| # | Screen | Platform | M# | Purpose | States |
|---|---|---|---|---|---|
| 5.1 | Create: basics | 📱🌐 | M2 | Title, cover photo, activity tags, focus tags, description | draft saved |
| 5.2 | Create: when and where | 📱🌐 | M2 | Date, time, repeat (weekly etc.), venue search (Google Places) or a vendor group slot, custom location + reveal rule | public-venue rule for strangers, vendor slot selected |
| 5.3 | Create: spots and go/no-go | 📱🌐 | M2 | Min / max, go/no-go time with a plain explanation, commit mode | free vs paid |
| 5.4 | Create: price and payout | 📱🌐 | M3 | Price per person → all-in price preview → "You'll receive $X"; refund policy; payout account set up? | no payout account (link to 9.6) |
| 5.5 | Create: who can join | 📱🌐 | M2 | Open / approval / invite link, verified only, guests can invite, eligibility (when enabled) | — |
| 5.6 | Create: review and publish | 📱🌐 | M2 | Summary as attendees will see it | validation errors |
| 5.7 | Published | 📱🌐 | M2 | Share prompt with the link card | — |
| 5.8 | **Manage event** | 📱🌐 | M2 | Commits vs minimum, go/no-go countdown, requests, attendee list (with "Invited by"), venue booking status, payout status | before go/no-go, confirmed, not happening, completed |
| 5.9 | Join requests | 📱🌐 | M2 | Approve or decline with profile preview | none pending |
| 5.10 | Edit event | 📱🌐 | M2 | Some fields lock once people commit (price, go/no-go earlier) | locked-field explanations |
| 5.11 | Cancel event | 📱🌐 | M3 | Shows the impact ("12 people will be fully refunded") | — |
| 5.12 | Recurring series | 📱🌐 | M2 | Manage the series: pause, change future occurrences | — |

## 6. Communities

| # | Screen | Platform | M# | Purpose | States |
|---|---|---|---|---|---|
| 6.1 | Community page | 📱🌐 | M4 | Upcoming events, announcements, regulars, hosts, tags, chat link (external) | public, request to join, pending, member, host view, private members list |
| 6.2 | Members | 📱🌐 | M4 | Members list (friends first) | hidden by host |
| 6.3 | Create community | 📱🌐 | M4 | Name, description, cover, tags, join policy, member-list visibility | — |
| 6.4 | Manage community | 📱🌐 | M4 | Hosts, settings, pending requests, remove members | — |
| 6.5 | Post announcement | 📱🌐 | M4 | Hosts only, ≤ 500 characters | — |

## 7. People

| # | Screen | Platform | M# | Purpose | States |
|---|---|---|---|---|---|
| 7.1 | Profile | 📱🌐 | M4 | Name, photo, bio, interests, communities, upcoming plans (as allowed) | self, friend, met-at, stranger, blocked |
| 7.2 | Save people you met | 📱🌐 | M4 | Faces from an event you attended; tap to save | none left |
| 7.3 | Friends and met-at lists | 📱🌐 | M4 | Friends; people you met, with where | empty |
| 7.4 | Crews list / crew detail / create crew | 📱🌐 | M4 | Private groups; invite a whole crew to an event | empty |
| 7.5 | Pitch an idea | 📱🌐 | post-MVP | Propose a plan to a crew with a threshold | — |

## 8. Plans

| # | Screen | Platform | M# | Purpose | States |
|---|---|---|---|---|---|
| 8.1 | My plans | 📱🌐 | M2 | Tabs: Going · Hosting · Past; each shows its status (waiting on go/no-go, happening, waitlisted) | empty ("Nothing yet. Explore what's on.") |
| 8.2 | Notifications inbox | 📱🌐 | M2 | Invites, results, requests, community events, new friend | empty, all read |

## 9. You and settings

| # | Screen | Platform | M# | Purpose |
|---|---|---|---|---|
| 9.1 | Edit profile | 📱🌐 | M2 | Name, photo, bio, neighbourhood, interests, new-to-Calgary |
| 9.2 | Privacy | 📱🌐 | M4 | Default attendance visibility, go quietly by category, private follows, private identity interests (view, delete, withdraw consent) |
| 9.3 | Notifications | 📱🌐 | M2 | Per-kind toggles, weekly digest opt-in |
| 9.4 | Payment methods | 📱🌐 | M3 | Saved cards via Stripe |
| 9.5 | Get verified | 📱🌐 | M5 | Stripe Identity flow |
| 9.6 | Payouts | 📱🌐 | M3 | Stripe Connect onboarding and status, payout history |
| 9.7 | Blocked and muted | 📱🌐 | M4 | Blocked users, muted inviters |
| 9.8 | Account | 📱🌐 | M2 | Email, phone, sign out, delete account (with explanation of what's kept) |
| 9.9 | Help and safety | 📱🌐 | M5 | Safety tips, how go/no-go works, contact |

## 10. Safety (reachable from anywhere)

| # | Screen | Platform | M# | Purpose |
|---|---|---|---|---|
| 10.1 | Report | 📱🌐 | M5 | Reason → details → confirmation; for users, events, communities, recaps, announcements |
| 10.2 | Block | 📱🌐 | M4 | Confirm and explain what blocking does |

## 11. Web only

| # | Screen | M# | Purpose |
|---|---|---|---|
| 11.1 | Landing page | M2 | Rebuilt in the new look, honest content, waitlist form. No invented social proof. |
| 11.2 | **Public event page** | M2 | Server-rendered; Open Graph image; "Count me in" works without the app, then asks to create an account at checkout |
| 11.3 | Web join flow | M3 | Guest → quick account (email code) → commit sheet → "Get the app" (optional) |
| 11.4 | Public community page | M4 | Server-rendered, shareable |
| 11.5 | Venue dashboard | M5 | Confirm requests (from the signed email link or logged in), group slots, bookings, payouts, connect a booking platform |
| 11.6 | Admin console | M5 | Reports queue (hate and safety first), moderation actions, tag management and tag requests, user lookup (audited) |
| 11.7 | Legal and help | M2 | Terms, privacy, community guidelines, refund policy |

## 12. System states (every screen)

- Loading skeletons (shaped like the content, not spinners)
- Offline banner and retry
- Error with a human message and retry
- Force-update and maintenance screens (📱)
- Account suspended (📱, built 2026-12-12): a plain statement, a link to the community guidelines, sign out, and an appeal email link when one is configured
- Deep-link landing: an event, community or invite link opens the right screen in the app, or on the web if the app isn't installed

## 13. Messages sent outside the app

| Message | Channel | M# |
|---|---|---|
| Sign-in code | Email | M1 |
| You're in (with calendar file) | Email + push | M2 |
| Invited by a friend | Push | M4 |
| New event from a community you follow | Push (can be turned off) | M4 |
| Join request (to host) / request approved or declined | Push + email | M2 |
| Hold failed: fix your card | Push + email + SMS (SMS not built: no provider chosen) | M3 |
| It's happening (receipt, with the place and calendar file) / not happening (nobody charged) | Push + email | M3 |
| It's happening / not happening, to the host and co-hosts (no amounts) | Push + email | M3 |
| Reminders 24 h and 2 h before | Push | M2 |
| Waitlist spot offer | Push + SMS (SMS not built: no provider chosen) | M3 |
| After the event: save people, recap | Push | M4 |
| Venue booking request | Email / SMS with a signed link | M5 |
| Payout sent (to host) | Email | M3 |
| Weekly "What's on" digest (opt-in only) | Email | post-MVP |

## Key flows (for end-to-end tests)

1. **Shared link → web → commit → happening:** 11.2 → 11.3 → 4.2 → 4.5 → (go/no-go) → 4.6
2. **Create a paid event:** 5.1 → 5.2 → 5.3 → 5.4 (→ 9.6 if no payout account) → 5.5 → 5.6 → 5.7
3. **Approval event:** 4.1 → 4.4 → (host) 5.9 → 4.5
4. **Not enough people:** go/no-go job → 4.6 "not happening" to everyone → 5.8 shows the outcome
5. **Hold fails:** hold job → 4.7 → fixed, or released → 4.8 to the next on the waitlist
6. **Friend invite:** 4.1 → 4.10 → invitee push → 4.1 → 4.2
7. **After the event:** 4.13 → 7.2 → mutual save → friendship → friend's plans appear on 2.1
8. **Find your people:** 1.8 → 3.1 "Find your people" → 6.1 → follow → community events on 2.1

## Count

About **75 screens and sheets** (12 web-only), plus system states and 13 kinds of outside message.

The MVP (M1–M4) needs about 60 of them. Design the **event card**, **event page (4.1)**, **commit sheet (4.2)** and **manage event (5.8)** first: they carry the product.

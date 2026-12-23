# ADR 0062: Home is "Your week", on a plain look with one type family

- **Status:** Accepted (chosen by Fahad on 2026-12-22)
- **Date:** 2026-12-22
- **Supersedes:** [ADR 0028](0028-corkboard-visual-direction.md) (the Corkboard look). The map style from 0028 carries over unchanged and is restated below.
- **Related:** [your-week-build-plan.md](../design/your-week-build-plan.md) (the work, cut into pull requests), [design-system.md](../design/design-system.md), [ADR 0009](0009-ui-foundation.md) (UI foundation, unchanged), [ADR 0020](0020-home-feed-computed-on-read.md) (Home is computed on read, unchanged), [ADR 0023](0023-private-places.md) (private places), [ADR 0030](0030-paid-participation-model.md) (go/no-go)

## Context

The Corkboard look ([ADR 0028](0028-corkboard-visual-direction.md)) was built on the web and in the Expo app in December 2026. A review of the built screens on 2026-12-22 found problems that are about structure more than colour:

1. **Home and Explore showed the same kind of list.** Nothing on Home said why a plan was there, and Home did not show the plans a person had already joined or a go/no-go that was about to be decided.
2. **The promise of a paid plan was hard to see.** "3 of 8 in" carried no minimum, no deadline and no "what happens if". The line "You won't be charged unless it happens" only appeared inside the join panel.
3. **One large card per plan.** Three plans took about 1,900 px on a phone, and the card depended on a photo a new host often does not have.
4. **Day one was empty.** A person with no friends and no communities saw a note and two buttons.
5. **After "Count me in" there was one line** and a calendar link, with nothing about the money or the next step.
6. **The look worked against dense screens.** The hand-written heading face was limited to 18 px and up, so rows of 13 to 16 px text could not use it, and tilt, tape and tear-off tabs each needed their own guard rails (cards only, reduced motion, server and browser agreeing on the tilt).

Three structures were mocked up on a plainer look and compared on 2026-12-22: **A, "Your week"** (Home is the next seven days), **B, "Make it happen"** (Home grouped by how close each plan is to its number) and **C, "Good company"** (Home grouped by person and community). The mockups are not in the repository. Fahad chose A with one part each of B and C.

## Decision

### 1. The look

A warm, flat page with one type family. The values are in `packages/design-tokens/tokens/` and listed in full in [your-week-build-plan.md](../design/your-week-build-plan.md#tokens).

- **Palette.** Sand `#F4EADA` page, paper `#FFFDF6` cards, white for the header, inputs and the commit bar, ink `#1E2B22` text, moss grey `#556057` secondary text, the same marker green `#2E6B3C` for the one primary action. **One second colour, burnt orange** (`#A8420F` as text, `#D9622B` as a line), for time: when a plan starts, today, and a go/no-go deadline. A pale yellow note (`#FFF0A8`) is used for words a person wrote themselves, at most twice on a screen.
- **Type.** Atkinson Hyperlegible Next for everything, headings at weight 700 with slightly tight letter spacing. Shantell Sans is removed. Outfit stays for the wordmark and Noto Naskh Arabic stays as the fallback for Arabic and Urdu.
- **Shape.** Cards have a 1 px border and a 16 px radius, no tilt, no tape, no pins and no speckled background. Buttons and tags are pills. The note is the only tilted element (1.4 degrees, static).
- **Spots are a sentence**, not tear-off tabs: "6 of 11 in" and, while a paid plan is short, "Needs 2 more by Thu, 7:00 p.m.".
- **Kept from ADR 0028:** roles, never raw colours, in Tailwind and in the app's `colors` object; a full dark role set on the web that follows the system and can be forced with `data-theme`; the contrast test over every pair in use, light and dark; Bow blue for focus rings; 44 px touch targets; Phosphor icons; the Expo app stays light only.
- **The map is unchanged.** Trailhead's warm topo style from ADR 0028 stays: colours in `tokens/map.json`, the style built by `packages/design-tokens/map/style.mjs`, published by `scripts/maps/publish-calgary-tiles.sh`. Map pins use the `brand` red.

### 2. Home is the next seven days

- **A strip of seven days** starting today, then one section per day. Each day holds, in this order: the plans the person is in or hosting, go/no-go moments, and plans from friends and followed communities. A day with nothing says so. The page ends with "That's your week" and a count.
- **Days are Calgary days.** A plan sits on the calendar day of its own start time in the event's time zone ([ADR 0035](0035-calgary-time-and-stale-time-zone-data.md)), wherever the viewer's device is. A plan that starts at 12:30 a.m. on Saturday is on Saturday. A plan the person is in that started yesterday and is still running is shown under today as "On now".
- **Go/no-go moments need no new data.** They are worked out from `price.goNoGoAt`, `spots` and `status` on the events Home already returns, and sit on the day of the deadline.
- **Beyond seven days** there is one "Later" list of compact rows, the person's own plans first. The 30-day window of the feed does not change.
- **What had no place in the mockup stays, below the week:** friends who are open to plans, and announcements from followed communities, each only when there is something to show. Recap photos were never on Home and stay on the event page.
- **A new person sees up to three plans from Explore**, each on its day and labelled as coming from Explore. They are returned only while the person has no friends, follows no community and holds no upcoming spot, request or hosted plan. The reason shown on each is the heading of the Explore list it came from ("For you" or "Popular in Calgary this week"). The matching interest is never named, because "For you" can use private identity interests ([ADR 0008](0008-identity-tags-and-sensitive-data.md)).
  *Note, 2026-12-23: only plans in progress or starting within 30 days, the ones Home shows, stop them. Someone whose only plan is further off gets them too. See [A1 in the build plan](../design/your-week-build-plan.md#a1-api-and-database), point 6.*
- **Wide screens** show the seven days as seven columns from 1280 px. Below that the days are a list.
- **The web shell** becomes a top header: the wordmark, notifications, a button to make a plan, the person's avatar, and four tabs (Home, Explore, Plans, People). The sidebar and the bottom tab bar go. The Expo app keeps its five bottom tabs, as settled on 2026-12-11.

### 3. The event page tells the money and the day as one list

- Order: photo, when, title, host, the host's note, tags, a box with the price, the count and the promise, then **"What happens, in order"**: saying you're in, go/no-go, the meeting point and the day's steps. Then who's in, the description, what leaving costs, and a short "New to Outpost?" for people who are signed out.
- The commit button stays in reach: a bar at the foot of the screen on a phone, a sticky card on a wide screen. The join panel itself, with every state it has today, exists once on the page.
- **"Coming on your own?"** (from option C) shows the host's arrival note in a section of its own.
- **After joining** there is a page of its own: "You're in", the hold or saved card, add to calendar, share, go quietly, and what leaving costs. **For a paid plan still short of its number** it leads with the count and the share (from option B): "That makes 7. One more and it's on."

### 4. Three new text fields on an event

All three are optional and plain text. Links are refused.

| Field | Limit | Who can read it |
|---|---|---|
| **Host's note** (`host_note`) | 80 characters, one line | Anyone who can see the event, on cards and the page |
| **Arrival note** (`arrival_note`) | 280 characters | Only a viewer who is given the exact place: everyone for a public venue shown publicly, otherwise hosts and people who are going. Staff reviewing a report also see it. |
| **How the day goes** (`day_plan`) | 6 lines of 60 characters | Anyone who can see the event, on the page |

- **Structured times wait.** "How the day goes" is free text, one step per line. A step carries its own time if the host types one. The steps up to the meeting point come from data that exists (price, go/no-go time, start time, place).
- **The arrival note follows the place.** It is the text most likely to describe a home or an exact spot, so it is returned only where the exact place is returned, never in lists, link previews, the page title, calendar files, emails or push messages. It is cleared wherever a private place is purged by ADR 0023, except on a staff removal, where the text of an event stays as evidence ([ADR 0056](0056-removing-a-reported-event.md)).
- **The host's note and the day's steps are public like the title.** The create form says so, and warns a host with a private place to keep the address out of them.
- **Moderation and reports.** There is no automatic text filter, as for titles and descriptions (as of 2026-12-22). A report on the event covers all its text. A removed event hides all three with the rest of the event.
- **Data export** includes all three for events the person hosts. **Account deletion** clears the host's note and the arrival note on every event the person hosted, past ones included, because they are first-person words signed with the host's name. The day's steps stay with the description on past events.

### 5. Never show what the product does not know

Left out of the build because no data is behind it (as of 2026-12-22):

- "4 of the 6 are coming on their own". Nobody is asked, so the section shows the host's arrival note only.
- Distances ("About 4 km from you"). The API returns none.
- "Dev and Rosa are open to plans that day". An open-to-plans note has an expiry, not a day, so it is not placed on a day and not used in the create form.
- "We've emailed you the details with a calendar file". No such email is sent on joining.
- Names of people going, for a viewer who may not see them. The page shows what `going.named` returns and counts otherwise.

### 6. The host is not counted

"6 of 11 in" counts guests. A host cannot join their own event and holds no spot, so the minimum and the maximum are about guests too. This is what the product does today and it does not change. The host is shown beside the count, never inside it.

### 7. It lands in pieces

The work is cut so that `main` works after every merge: tokens and shared pieces first, with class names kept so untouched screens pick up the new look; one API pull request with one additive migration; then one screen at a time. The order, the files and the cut line for 2026-12-24 are in [your-week-build-plan.md](../design/your-week-build-plan.md).

## Consequences

- The web and the Expo app read the same tokens, so the app takes the new colours as soon as the token change merges, before its own screens are rebuilt. No store build exists yet, so nobody sees the in-between state.
- Two font files fewer on the web and in the app once Shantell Sans is removed. The Expo app needs a new development build after that.
- New roles (`surface-raised`, `signal`, `signal-line`, `signal-surface`, `on-signal-surface`, `on-note`, `on-note-muted`) each need a dark value and lines in the contrast test. The roles `pin`, `tape`, `highlight` and `on-highlight`, the `hand` radius and the card tilts stay in the tokens with neutral values until the last pull request removes them.
- The mockup's input border (`#B9B2A3`) is 2.1:1 on white, below the 3:1 that WCAG 1.4.11 asks for. Inputs, radios, checkboxes and secondary buttons use `border-strong` (`#857F6F`, 3.4:1 or better on every surface) and are a little darker than drawn.
- Home needs every plan the person is in for the week, so `GET /v1/home` returns up to 30 of their plans, where it returned 5. Clients that showed the first three still do.
- A person who leaves their only community and has no plans becomes "new" again and sees the Explore plans again. Home is computed on read and stores no "has seen" flag.
- Free text can still leak an address into the host's note or the day's steps, as it can into a title or description today. The form warns; reports are the control.
- The event page and the join panels are reordered while payment fixes are in flight on the same files. The plan orders those pull requests.

## Alternatives considered

- **Option B's Home (grouped by "waiting on a few more").** It makes the go/no-go mechanic visible everywhere, but free plans have no go/no-go, and at launch most plans are short of their number, so Home would read as a board of plans that are struggling. Its moment after joining is kept.
- **Option C's Home (grouped by person).** The warmest for a newcomer, but it repeats a plan under each friend who is in, needs a network Outpost will not have at launch, and shows the most about attendees to a stranger. Its "Coming on your own?" section is kept.
- **The new structure on the Corkboard look.** The week view is rows of small text and a seven-column board. The heading face could not be used under 18 px, and tilted cards in a 157 px column do not hold a title and a button.
- **Structured steps for the day (time, title, detail).** Clearer data, but it needs a list editor on web and mobile and validation of times against the event. Free text keeps the idea and can be parsed later.
- **A go/no-go item returned by the API.** Not needed: the fields are already on every event summary.
- **A stored "first week" flag for the Explore plans.** Simpler to describe, but it adds a column and a write on Home for something the read already knows.
- **Top tabs in the Expo app, as on the web.** Bottom tabs are the platform convention and were settled on 2026-12-11. The app takes the look and the screens, not the web header.

# Social model: early Facebook + Reddit, but offline

*Last updated 2026-09-29. This is the north-star reference for the social layer. [vision.md](vision.md) summarizes it.*

## The idea

| Borrow from | What made it work | Outpost's version |
|---|---|---|
| **Early Facebook** (roughly 2005–2008) | You mostly saw **what your friends were up to**, with real identities and a local network (your campus). Groups helped you find your people. | Home shows **what your friends are doing in real life**: the plans they're going to, the communities they joined. It's local (your city) and uses real names and faces. |
| **Reddit** | You **subscribe to communities you like**; home is your communities, with an easy way to **discover more** (related subreddits, r/popular). | **Communities** you follow: run clubs, board-game nights, supper clubs, newcomer groups. Home is your communities' upcoming events, and Explore finds new ones. |
| **What both missed** | Both kept you **online**: scrolling, posting, arguing. | **Every screen ends in a plan.** The unit of content is an **event**, not a post. Success means you left the house. |

## Design rule: the unit is a plan, not a post

- The feed shows **plans and outings**, never status updates, memes or link shares.
- **There's nothing to do in Outpost except decide to go somewhere.** No comment threads, no DMs, no likes (conversation goes to WhatsApp, iMessage and similar).
- **The feed has an end:** "You're all caught up. 4 plans this week from your people." Chronological order, no engagement ranking.
- **The north-star metric is outings per active user per month.** Time in the app is **not** a goal, and less time in the app for the same number of outings is better.

## The three surfaces

### 1. Home ("Your people")

Chronological and limited to **your friends and your communities**. It's the early-Facebook feed, but offline.

Examples:
- "**Maya** is going to **Pottery Night** · Sat 7 pm · 3 spots left" → one tap: "I'm in too"
- "**Jordan and 2 friends** joined **Bow River Run Club**"
- "**Bow River Run Club** posted **Sunday 10K** · 12 going"
- "**Sam** is **open to plans** this weekend: food, climbing"
- "**Your crew 'Sunday Soccer'**: Priya pitched *Kananaskis hike, Sep 12*. 4 of 6 in"
- After the event: "**You, Maya and 5 others** went to **Pottery Night**" with an optional photo recap and a "Save people you met" prompt.

### 2. Explore ("Find your people")

Discovery is Reddit-style: you go to it, it isn't pushed at you.
- **Browse by interest cluster** (active, outdoors, food, creative, games, learning, newcomers and culture, family).
- **"Popular in Calgary this week"** (the r/popular equivalent), ranked by commits and repeat attendance, not clicks.
- **Related communities:** "People in Bow River Run Club also go to *YYC Trail Runners* and *Sunday Brunch Club*."
- **Friends-of-friends signal:** "2 friends go to this."
- A map and a "this weekend near me" view.

### 3. Community pages (subreddit / Facebook Group equivalent)

- Name, cover, interest tags, the neighbourhood, and "welcomes beginners / newcomers".
- **Upcoming events** (the main thing), plus past events with photo recaps.
- **Hosts** and **regulars.** A regular is someone who attended 3+ times. The badge is earned by showing up, not by posting.
- **Announcements** from hosts only: short, event-related ("Moving to the new court on Thursdays"). **No comment threads.** A community's chat link (WhatsApp group, Discord) can be listed.
- Members: people who follow it. Friends who are members are shown first.
- Joining can be open or by request (for private communities such as a closed book club).

## Relationships

| Type | How it forms | What it unlocks |
|---|---|---|
| **Friends** (mutual) | Both people save each other. Usually happens after meeting ("Save people from Pottery Night"). A friend request from a profile is also allowed. | See each other's plans on Home, "open to plans" status, invite to crews |
| **Met at** (one-way save) | You saved someone after an event; they haven't saved you back yet | Private context: "You met Sam at Pottery Night, Aug 3". No feed access to their plans. |
| **Crews** | Private friend groups you create | Pitch an idea; invite the whole group in one tap |
| **Communities** | Follow or join | Their events on Home; you appear in the members list |

**Privacy defaults** (early Facebook: friends see your stuff, strangers don't):
- Friends see what you're going to. Each person can override this per event (going "quietly").
- Community members see you're a member.
- Strangers see only your name, photo, interests and communities, unless you make more public.

## Inviting friends to events

*Decided 2026-09-29.*

- Anyone who is **hosting or going to** an event can invite friends to it, **if the host allows it**.
- A host setting on each event, **"Guests can invite friends"**, is **on by default for open events** and **off by default for approval-required and invite-only events**. The host can always override.
- **How it works:**
  - "Invite friends" opens your friends and crews list. Each invitee gets a notification: "Maya invited you to Pottery Night · Sat 7 pm · 3 spots left". It's something a friend chose to send, so it counts as a chosen notification, not a push.
  - The invitee still goes through the event's normal rules: approval if required, eligibility attestation if "only for", capacity, then the usual commit-and-pay flow.
  - For people who aren't on Outpost, the same invite becomes a **share link** (WhatsApp / iMessage). They can join on the web without the app.
- **Anti-spam limits:**
  - Invites go to friends only (not to "met at" or strangers).
  - One invite per person per event.
  - The invitee can mute invites from a person.
  - A per-user daily cap (e.g. 30).
- **The host sees who invited whom** ("Invited by Maya"), which helps with approval decisions and growth tracking.
- Invites are the main **viral loop inside the app**, alongside the share link outside it. Track **invites sent → commits** per event.

## Community and recap rules

*Decided 2026-09-29.*

- **Community announcements are posted by hosts only.** There are no member posts or comment threads.
- **Photo recaps can be posted by any attendee** of a completed event (the participant status must be `captured` or free-RSVP `attended`):
  - They appear on the event's past-event page, for the host team and the people who were there; the uploader may also share a photo with the community (open events at a public venue, no sensitive tag, shown after 48 hours). Refined 2026-12-16 in [ADR 0050](../adr/0050-event-recap-photos.md).
  - The host can remove any recap photo, and anyone can report one.
  - Faces-of-others consent (refined 2026-12-16, ADR 0050): there is no untagging. Anyone in a photo can ask for it to come down. Someone who was there removes it at once for their first 10 requests on an event, and staff can review and undo those; later requests, and community members' requests, hide it until a moderator looks, up to 10 a day, after which the normal report remains. A host asking for themselves removes it as a host, which is audited. The uploader is told someone asked, never who.
  - Uploader names follow the uploader's attendance visibility (quiet, friends-only).
  - Uploads go through automated image moderation (e.g. **Amazon Rekognition** content moderation) before they appear.
- **"Open to plans" is visible to all friends.** It isn't shown to "met at" connections or strangers.

## How this pushes people offline

- **Every feed item has a one-tap way to go with them** ("I'm in too", which uses the same frictionless commit and payment flow).
- **The value of the network grows by meeting people,** not by posting. Friends mostly form after an event.
- **Recaps celebrate going out** ("You went to 4 things this month and met 9 people"), not app streaks.
- **"Pitch an idea"** turns "we should hang out sometime" into a plan with a threshold and a date.
- Any messaging is handed off to other apps, so there is no in-app place to "hang out online".

## MVP impact

The friend activity feed **moves into the MVP** (it had been deferred), because it's the core of the vibe. MVP social scope:
- Friends (mutual saves) and "met at";
- Communities (follow, events, announcements);
- Home (friends + communities, chronological);
- Explore (by interest, popular this week, related communities);
- Crews;
- **friend invites to events** (host-controlled);
- **identity and cultural community tags** ("focused on"), see [identity-communities.md](identity-communities.md).

"Pitch an idea" and photo recaps come right after the MVP.

## Resolved (2026-09-29)

- Community interaction: **host announcements only.**
- Photo recaps: **any attendee,** with host removal, self-untagging and automated moderation.
- "Open to plans": **visible to all friends.**

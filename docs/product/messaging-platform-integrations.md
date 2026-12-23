# Messaging and community platform integrations

*Proposal, 2026-12-11. Status: **Accepted by Fahad on 2026-12-11**, phase 1 approved to build ([ADR 0047](../adr/0047-links-first-messaging-integrations.md)). Decisions: links first (OQ-16), chat link shown after the event to attendees only (OQ-17), WhatsApp messaging decided later with the SMS provider (OQ-18), Discord links only with no connector planned (OQ-19). Vendor facts were read from the vendors' own pages on 2026-12-11 and are cited in [Sources](#sources). Anything not confirmed is marked **UNVERIFIED**. Legal points are marked **for legal review**; none of this is legal advice.*

## The ask

On 2026-12-11 Fahad asked how existing groups, WhatsApp above all, can use Outpost to create, share and invite to events, and how people can keep talking after a good event. Outpost has no in-app chat ([social-model.md](social-model.md)), so conversation has to live elsewhere. This doc says what each platform allows, what Outpost should build, and what it should not.

## Direction (accepted 2026-12-11)

**Integrate by links, not by bots.** Outpost makes it very easy to carry an event or a community into a WhatsApp group (share links, a link card, a one-tap join page), and lets hosts attach a group invite link that only the right people can see. Outpost does **not** join, read or post into anyone's WhatsApp group, does **not** run its own WhatsApp number as a participant, and sends no WhatsApp messages in the first phase. The one thing WhatsApp does not allow, an app creating a large group for attendees, turns out to be capped at 8 people anyway, so the host-attached link is the right design and not a compromise. A Meta business account is only worth creating if Outpost later wants to send its own transactional messages there, and that is a separate decision.

## What is possible, by platform

Checked 2026-12-11. "Third party" means an app like Outpost.

### WhatsApp

| Question | Finding | Source |
|---|---|---|
| Can a third party join, read or post into an existing consumer group, or read its members? | **No supported way found.** The Business Platform's only group feature creates new groups for a business number. Nothing in the Groups API pages describes adopting or reading a consumer-made group. A Meta developer forum post (unofficial) says the same. | Groups API pages, forum post |
| Unofficial clients and automation | Prohibited. The Messaging Guidelines (updated 2026-09-23) list using "unofficial clients, bulk messaging, auto-messaging, auto-dialing, or automation" to harm WhatsApp or its users as conduct they act on. The Terms of Service bar bulk and auto-messaging and unauthorized automated account creation. The Cloud API overview says "Using unauthorized third-party tools is prohibited." Numbers using unofficial tools are reported banned by operators (forum post, unofficial). **Ruled out.** | Messaging Guidelines, Terms, Cloud API overview |
| Share and click-to-chat links | `https://wa.me/?text=<urlencoded>` opens a contact picker with the text prefilled. `https://wa.me/<number>?text=...` opens a chat with that number. The official page says the prefilled message "will automatically appear in the text field"; whether the person must press send is not stated in so many words,; treat it as **UNVERIFIED** and check on real phones. Outpost already ships the `wa.me/?text=` share on web and mobile. | Click to chat FAQ |
| Link previews | Outpost already serves an Open Graph card for event pages (screen 4.11). **UNVERIFIED:** WhatsApp's own rules for preview image size, who builds the preview (the sender's phone or Meta), and caching. Test on real phones before launch and use a new URL when the card changes, because Meta's own Open Graph guide says images are cached by URL. | Facebook webmaster guide (for the Facebook crawler only) |
| Group invite links | An admin creates one by hand from group info ("Invite to group via link"), format `https://chat.whatsapp.com/<code>`. Admins can **Reset link**, which kills the old one. Groups hold up to 1,024 people. Admins can turn on **Approve new members** (off by default), so a link only creates a request. | Group FAQ, join approval FAQ |
| Communities | Several groups under one umbrella with an announcement group. **UNVERIFIED:** member limits. No API found; the Cloud API overview lists "Groups" only. | Communities page |
| In-group Events | A member creates an event in a chat, with Going, Maybe and Not going. One host, 2,048 character description, invitees limited to people already in the chat, **cannot be forwarded**, and new members cannot see earlier events. **No public API, link or export found**, so Outpost can neither create nor read them.  There is no way to connect them. | Events FAQ |
| Business Platform (Cloud API) | Business-to-person messages through Meta. Needs a Meta business portfolio, a WhatsApp Business Account, a phone number registered through the API (not usable on the consumer app at the same time, see the coexistence page, **UNVERIFIED**), a display name Meta approves, and a payment method. Business verification (documents, timing) is **UNVERIFIED**; the pages read did not list them. New portfolios start at 250 unique people per 24 hours outside the service window, and raise to 2,000 with verification, then higher tiers. | Get started, Messaging limits, Display names |
| Template categories and the window | Marketing, utility and authentication templates, each approved by Meta (Meta may reclassify a utility template as marketing). Inside a 24-hour window opened by the person's own message, free-form replies are allowed. Outside it, only approved templates. | Template categorization, Send messages |
| Opt-in | The policy says a business may contact people only if they gave their mobile number and opted in, and the opt-in must clearly say so and name the business. | Business policy, Getting opt-in |
| Pricing | Charged per delivered message, by category and by the recipient's market. Canada sits in the "North America" region with the US. The current rate set is effective 2026-10-01. Service messages get 1,000 free per business number per month from that date. **The Canadian rate is UNVERIFIED:** Meta publishes rate cards as downloads that could not be read, and CAD is not among the billing currencies listed. Not recorded here. | Pricing page |
| Groups API | Open to businesses with an Official Business Account on Cloud API (not the Business app). **A group holds at most 8 participants**, 10,000 groups per number, one Cloud API business per group. The business **cannot add people**: it creates a group, gets an invite link, and people join by link or join request. Text, media and templates work; interactive messages, calls and edits do not. Group messages are billed per delivered message. | Groups API landing page, reference, error codes, pricing |

The 8-person cap is on Meta's own landing page ("Max group participants: 8"), with error 131204 for going over. That alone rules out "Outpost creates the after-event group" for a normal event. Even if Meta lifts the cap later, Outpost's business number would sit in every group, which cuts against the no-chat rule ([ADR 0047](../adr/0047-links-first-messaging-integrations.md)).

### Other platforms, more briefly

| Platform | What a third party can do | What it cannot | Use for Outpost |
|---|---|---|---|
| **Discord** | Incoming webhooks post into one channel with no bot. A bot added by the server owner can create **scheduled events** (`POST /guilds/{id}/scheduled-events`, external events need a place and an end time, 100 active events per guild), create invites, and read member info with OAuth. | Bots cannot accept ordinary invites; an admin has to authorise them. | Technically the best fit for a connector (Outpost events as server events), but **not planned** (Fahad, 2026-12-11). A Discord invite link is handled like any other chat link. A later ADR can reopen it. |
| **Telegram** | Bots can be added to groups (privacy mode on by default). Share links `t.me/share/url?url=&text=` exist. Bot deep links `t.me/<bot>?start=` and `?startgroup=`. Bots can make invite links in chats they administer. | No method found for a bot to create a group. | Add a Telegram share button now (a link only). A bot only if hosts ask. |
| **Facebook Groups and Events** | Graph API Event reads exist. | Creating, updating and deleting events on that endpoint is refused ("You can't perform this operation on this endpoint"); Group events need the Groups API feature. The Groups API withdrawal in 2024 is **UNVERIFIED** (not found in the changelog pages read). | Do not build. A plain share link is enough. |
| **Instagram** | Sharing to Stories from an app: needs a Facebook App ID, a 9:16 background (at least 720 by 1280), `instagram-stories://share` on iOS. | Link stickers not confirmed (**UNVERIFIED**). | Optional later: a Story card image of the event. |
| **Messenger** | Send API to people who messaged a Page, 24-hour window; some message tags stopped working on 2026-04-27. `m.me` links open a chat with a Page. | No group chat support found. | Do not build. |
| **Signal** | **UNVERIFIED.** Signal's support site refused the fetch. | | Copy-link only. A Signal group link can be pasted into a chat link field like any other. |
| **iMessage** | **UNVERIFIED.** Apple's LinkPresentation pages returned titles only. Messages builds link cards from a page's metadata, so the existing Open Graph card is expected to work; test it. | | Nothing to build. Test the card on iPhone. |

## The user's side: three jobs

### Job A. An existing WhatsApp group starts using Outpost

The group already exists, and Outpost cannot see it. So the admin brings Outpost to the group, not the other way round.

**What the admin does (links only, no Meta account):**

1. Creates a community (or an event) in Outpost. About four taps once signed in: name, area, interest, create.
2. Taps **Share to WhatsApp** on the community page. The `wa.me/?text=` sheet opens with a message and the link: *"Bow River Run Club is on Outpost now. Sunday 10K at Prince's Island, 9 am. Join here: outpost.example/c/bow-river-run-club-k3m9qa"*. They pick their group and send. That is the whole "invite the group".
3. Optionally pastes the group's own invite link into the community's chat link field (already built, shown to members only), so people who join Outpost can find the group.

**What a member sees when they tap the link without an account or the app:**

- The link opens in the phone's browser (or WhatsApp's in-app browser; **UNVERIFIED** whether a web session survives there, so test it). It lands on the public page (screens 11.2 and 11.4), server rendered, with the link card they already saw in the chat.
- They can read everything public with no account. "Count me in" or "Follow" asks for an email code (screen 11.3), then continues where they were. No password and no app install.
- If they have the app, the same https link should open the app (universal links and App Links). That needs the Apple and Android association files on the domain, which come with the domain, so they are not buildable until it exists.
- **Deferred deep links** (install the app, then land on the right event) need a third-party attribution vendor or a clipboard trick. **Not recommended at launch**: the web page is the fallback, and the web flow already works without the app. Revisit when mobile installs from shared links are measured.

**What a Meta business account would add:** nothing for this job. A business number cannot enter the existing group.

**Not possible at all:** Outpost reading who is in the WhatsApp group, adding them in bulk, or posting the weekly event into the group by itself. The admin shares each event (one tap from the share sheet). The nearest honest shortcut is a reusable "Share this week" message on the community page that fills the wa.me text with the next three events.

### Job B. Creating, sharing and inviting from Outpost into a group

- **Share** (links only, built): wa.me share for events and communities. Add a Telegram `t.me/share/url` button and keep copy link. Add a Story card for Instagram later.
- **Invite** (built): in-app invites go to friends and crews, with the daily cap, per [social-model.md](social-model.md#inviting-friends-to-events). A person who is not on Outpost gets the same invite as a share link.
- **A "Share this week" message** for hosts to paste into their group, assembled from the community's next events. Links only.
- **Reading the group's replies back into Outpost** (for example turning "I'm in" messages into RSVPs): **not possible** for consumer groups, and bots in the business number's own groups cap at 8. Do not promise it.
- **Create from a group**: not possible. The flow always starts in Outpost.

### Job C. After a good event, people keep talking

**Recommended (links only):** the host pastes a group invite link while editing the event or after it ends. Outpost shows it **after the event ends, to attendees only** (decided 2026-12-11), the same rule as photo recaps: participant status `attended`, or a paid spot that was `captured`. The exact rules are in [Phase 1 build spec](#phase-1-build-spec). The after-event screen (4.13) shows it as "Keep talking: join the WhatsApp group". Link types are small and recognised by pattern: WhatsApp, Discord, Telegram, Signal. Communities already have this for their own chat link: an optional `chatLink` (`Community.chatLink`), validated as an `https://` URL of any host and returned only to members of the community (`communities.service.ts`), and the mobile app checks the link's scheme before opening it (MOB-4, PR #40). The proposal extends that: events get an equivalent field with an attendee-only rule, and both fields gain the known-host check below.

Why this is the right answer and not a stopgap:

- **Outpost cannot create the group** for a normal event. The Groups API stops at 8 people and cannot add anyone, and the business number would sit in every group.
- **The host controls the room.** They are an admin and can approve new members and reset the link.
- **It matches the no-chat rule.** Outpost holds a link, not the conversation.

**What a Meta business account would add:** Outpost could create a small group (up to 8) and send each person an invite link by template message. Useful only for tiny events, and it makes Outpost an operator of chats. **Not recommended.**

**Not possible:** reading the group, seeing who joined it, removing someone Outpost suspended from a group they already joined, or making WhatsApp Events and Outpost events agree.

## Privacy and safety

Outpost shows the host and the attendee the following things plainly, before a link is attached or opened.

- **Phone numbers.** In a WhatsApp group other members normally see your number. This is the single biggest cost of the after-event chat for people who met strangers at an event. Whether a 2026 username or hidden-number feature changes it is **UNVERIFIED**. The link screen should say: "Everyone in this group can see your phone number." Show it every time before the first tap on a chat link.
- **Opt-in by attendee.** The attendee chooses to open the link. Outpost never adds anyone.
- **Blocks.** Outpost's block hides people from each other inside Outpost ([OQ-3](../open-questions.md#resolved)). It cannot reach into WhatsApp. If two attendees have blocked each other, both still see the same link. State this plainly in the screen's help text. A person who is blocked by the host, or who the host removed from the event, does not see the link.
- **Suspended accounts.** A suspended account cannot see chat links. A person already inside a group keeps their place; the host can remove them and reset the link. Say so in the host guidance.
- **Forwarded links.** A group invite link works for anyone who has it. Guidance for hosts: turn on "Approve new members", and use **Reset link** after the event window. Outpost cannot tell who a link was forwarded to.
- **Under 18.** Launch is 18+ ([ADR 0007](../adr/0007-launch-scope.md)). Before any under-18 rollout, chat links and the share sheet must be hidden from minors and the whole feature reviewed.
- **Link hygiene.** Today any `https://` host is accepted. Accept only known link shapes (`chat.whatsapp.com`, Discord and Telegram invite hosts, Signal group links). Reject others so the field cannot be used for phishing. `safeExternalHref` already limits schemes.
- **Moderation.** A reported chat link goes through the same report flow as other host content ([ADR 0019](../adr/0019-reports-moderation-and-account-deletion.md)).

### Consent and Canadian anti-spam law (for legal review)

**UNVERIFIED and for legal review.** The CRTC and Justice Laws pages refused automated fetches on 2026-12-11, so none of the Act's wording was read here.

- With the links-only plan, **Outpost sends nothing over WhatsApp**. The user sends the message from their own phone. Whether that could count as Outpost's commercial electronic message is the question to ask counsel; our expectation is no, but it is UNVERIFIED.
- Phase 3 (if it ever happens) means Outpost sends messages itself. Then Canada's anti-spam law, WhatsApp's opt-in rule (read, above) and Outpost's own rules all apply: express consent recorded per person and channel, a sender name, and a working stop. Counsel should say which messages count as transactional ("your spot is confirmed") and which are promotional ("a new event near you"), and how to treat a friend-of-a-friend invite.
- A phone number collected for WhatsApp is still a phone number: it needs the same code-confirm step as texts ([ADR 0013](../adr/0013-sign-in-methods-at-launch.md)) and a mention in the privacy policy.

## Architecture

Nothing here needs a connector, because nothing sends anything in phase 1. Keep it small.

- **A link type registry** in the API (one list: `key`, host patterns, label, icon, whether it needs a phone number warning). WhatsApp, Discord, Telegram, Signal. This follows the "one interface plus a registry" rule ([vendor-integrations.md](../architecture/vendor-integrations.md)) without an interface to call. Validation in `packages/validation` reuses it.
- **Event chat link.** Communities already have `chatLink`; events have no equivalent. One optional field on an event, `chat_link`, set by the host, visible only to users who may see recaps. Reuses the recap permission check. No new queue, no worker.
- **Share targets** in the share sheet are a small list too (WhatsApp, Telegram, copy, system sheet).
- **If phase 3 happens:** a `MessagingChannel` connector (send template, receive webhook) joins the vendor registry, runs in a worker behind the outbox ([ADR 0006](../adr/0006-async-and-scheduling.md)), keeps credentials in Secrets Manager, and records consent in a table. Design it only then.
- **Domain and deep links:** the Apple and Android association files and the web preview behaviour depend on the real domain ([build-plan.md](../build-plan.md)).

## Phased plan

| Phase | Needs | Work | Not in this phase |
|---|---|---|---|
| **1. Now (built 2026-12-11)** | No accounts | The [Phase 1 build spec](#phase-1-build-spec) below | Any message sent by Outpost |
| **2. With the domain** | A real domain on the web and the app stores | Universal links and App Links; check the in-app browser flow; the Story card image | Deferred deep link vendor |
| **3. Decide later, with the SMS provider (OQ-18)** | A Meta business portfolio, business verification, a phone number, a payment method, template approvals, legal review | Transactional messages by WhatsApp template (for example "your spot is confirmed" to people who opted in), if text sending is wanted ([ADR 0013](../adr/0013-sign-in-methods-at-launch.md)) | Marketing messages; groups |
| **4. Not planned** | | Discord is links only; no connector (Fahad, 2026-12-11). A later ADR can reopen it | Any Telegram or Discord bot |

### Phase 1 build spec

Approved 2026-12-11; to be built after the payments stack merges. Everything here needs no outside account.

**Built (2026-12-11).** Done: the event field and its visibility rule, the registry for both fields, the notice, the host field, the Telegram share and "Share this week", web and mobile. Open: the manual checks on real phones (none could be run). Where the build differs from the text below, or the text was silent:

- **A separate route sets the link** (`PUT /v1/events/:id/chat-link`). The event edit route refuses events that are over, and the spec wants the host to set the link "before or after the event". The create and edit routes accept `chatLink` too. The web host field is on the manage screen, which works before and after the event; the create and edit forms don't repeat it. The app has a manage screen only on the web, so hosts set it there.
- **Section 2 says a block makes the event 404,** and it does; so a blocked person gets no link because they get no event.
- **Section 2 says suspended accounts are "refused by the auth guard".** On the event page (optional sign-in) a suspended account is treated as signed out rather than refused, so it gets `null`. The API also checks the account is active.
- **"Paid spot captured" means** participation `going` with payment state `captured`. A `no_show` with a captured payment does not see the link (the not-shown list wins).
- **Registry path rules.** Discord `discord.gg/<code>` is allowed with no path prefix; `chat.whatsapp.com/invite/<code>` is accepted as well as `/<code>`; Signal links carry the group in the fragment (`signal.group/#...`). The exact invite code shapes are **UNVERIFIED**, so the check is the host plus an invite-shaped path.
- **Host guidance (section 6)** is short help text on the field rather than a separate help page.
- **Repeating events** don't copy the link to later occurrences.
- **"Share this week"** uses the community's next three events, not only this calendar week.

**Review fixes (2026-12-11, PR #52).**

- **The host's account must be active.** Attendees don't see the link while the event's host is suspended or deleted. A suspension also clears the link on all of the host's events, past and running ones included. Lifting the suspension does not bring the link back; the host can add it again.
- **Paid events need a captured payment.** On a paid event the link needs `attended` (or `going`) and a `captured` payment. Since OQ-21 (2026-12-16) the completion job marks only captured people attended; the rule is `wasThere` in `event-view.ts`, and a refund after the event still ends access.
- **Stricter registry.** No query string on any link type, and no Telegram action paths (`t.me/proxy`, `t.me/share` and the like; the list is UNVERIFIED). A fragment only for Signal.
- **`PUT /v1/events/:id/chat-link` needs `chatLink` in the body** (a link, `''` or `null`). An empty body is an error, not a clear.
- **Audit event:** every set, change or clear writes `event.chat_link_changed`, with the link type and host but never the link itself ([logging-events.md](../compliance/logging-events.md)).
- **Moderators see it.** The report queue (`GET /v1/admin/reports`) includes an event's chat link, so a report about it can be judged. Nowhere else outside the attendee rule returns it.
- **Community hosts see their stored link** even when it fails the registry, with a note that members no longer see it. An unrelated save keeps it.

**Second review fixes (2026-12-11, PR #52).**

- **The link belongs to whoever set it.** Co-hosts can set the link too, and a co-host's link points into the co-host's group, not the host's. `events.chat_link_set_by_user_id` records who set it: the person who saved a new link through create, edit or `PUT /v1/events/:id/chat-link`. Sending the same link again (an unrelated save) keeps its setter, so re-saving a co-host's link does not move it onto the host; saving a different link makes the person who saved it the setter. Clearing the link clears the setter.
- **Attendees see it only while both accounts are fine.** On top of section 2: the host and the setter both have active accounts, the setter is still the host or a co-host of the event, and there is no block either way between the viewer and the setter (a block with the host still makes the event a 404). A link with no recorded setter is shown to the hosts only. Hosts and co-hosts always see it.
- **Suspension and account deletion clear every link the person set,** on any event (hosted by them or by someone else; past, running or upcoming), as well as every link on events they host. The event itself is untouched when they only co-host it. Lifting a suspension brings nothing back.
- **A co-host who stops being a co-host** (decided 2026-12-11): their link stops showing to attendees at once, because the setter must still manage the event. Today the only way a co-host stops being one is deleting their account, which clears the link. Any route that removes a co-host later must also clear the link that co-host set, in the same transaction, so the host is not left looking at a link attendees no longer get.
- **Lock order.** Suspension and account deletion lock every event they will change (including the ones whose link they clear) by id first, then the user row, so the two cannot deadlock.
- **A WhatsApp link loses its query string on save** (OQ-22). `https://chat.whatsapp.com/<code>?mode=ac_t` is stored as `https://chat.whatsapp.com/<code>`, and a fragment goes too. That WhatsApp adds `?mode=` is **UNVERIFIED**. The other three types still refuse a query string, now with `errors.event.chatLinkQuery` / `errors.community.chatLinkQuery`: "Remove everything from the question mark (?) onward, then save the link again."

**1. The event chat link field**

- New optional column on events, `chat_link` (`VARCHAR(300)`, null by default), mirroring `Community.chatLink`. Migration and Prisma field with a doc comment. The host (and co-hosts who can edit the event) can set, change or clear it, before or after the event.
- Add to the event create and update DTOs, the OpenAPI document (`pnpm --filter @outpost/api openapi`) and the web and mobile event forms.
- **Validation** lives in `packages/validation` and is shared by the API and both clients. It replaces the community's bare `https://` check, so both fields use it:
  - `https://` only. No `http://`, no other scheme, no credentials in the URL, no port.
  - The host must be on the known list, matched exactly or as a subdomain where noted: `chat.whatsapp.com`; `discord.gg`, `discord.com` (path `/invite/`); `t.me` and `telegram.me` (path `/+`, `/joinchat/` or a public username); `signal.group` (Signal group links), `signal.me`.
  - The known list is one array of link types (key, label, hosts, path rule, `showsPhoneNumbers`), the registry from the Architecture section. Adding a platform is a one-line change.
  - Max 300 characters (the column). Trim whitespace. Empty string clears.
  - Error key `errors.event.chatLink` and `errors.community.chatLink` with the copy "Paste an invite link from WhatsApp, Discord, Telegram or Signal." (no em dashes).
- Existing community links that fail the stricter check stay as stored but are not shown until the host saves a valid one. Count them in a migration report before turning the check on.

**2. Who sees the event link, and when**

The API returns `chatLink` on the event only when all of these hold; otherwise it returns `null` (never an empty string, and no field hints):

- the event has ended (status `completed`, or its end time has passed, in Calgary time per [ADR 0035](../adr/0035-calgary-time-and-stale-time-zone-data.md)) and was not cancelled;
- the viewer's participation status is `attended`, or their paid spot was `captured` and the event ended (the recap rule in [social-model.md](social-model.md#community-and-recap-rules));
- the viewer is **not** blocked in either direction with the host (OQ-3: a block hides the host's events entirely, so the event 404s);
- the viewer's account is **not suspended** (suspended accounts are already refused by the auth guard; add a test so it stays that way);
- hosts and co-hosts always see it, so they can check what attendees will see.

Not shown to: people who were only interested, on the waitlist, declined, cancelled, `no_show`, or whose payment was released. Not shown on public pages or in link previews. Not included in search, Explore, notifications or emails. The community link keeps its current rule (members only).

**3. Where it appears**

- Web and mobile after-event screen (4.13) and the event page after the event: a button "Keep talking: join the WhatsApp group" (label from the link type: WhatsApp, Discord, Telegram, Signal). Show it only if the API returned a link.
- Tapping first opens a one-time-per-link sheet with the phone number notice below, then the button "Continue to WhatsApp". The mobile app checks the scheme before opening (MOB-4).
- The host's event form shows the field with help text: "Turn on Approve new members in your group, and use Reset link when the chat winds down. People you remove from the event can still use a link they already have."

**4. The phone number notice** (all text goes through `packages/i18n/locales/en.json`, so `pnpm check:copy` covers it)

- Title: "Before you join the group"
- Body for WhatsApp: "Everyone in a WhatsApp group can see the phone numbers of the other members. Outpost cannot see the group or remove anyone from it. If you have blocked someone on Outpost, they can still be in the group."
- Body for Telegram, Discord and Signal: "People in this group may see your username or phone number, depending on your settings there. Outpost cannot see the group or remove anyone from it."
- Buttons: "Continue to WhatsApp" and "Not now". The host's version of the sheet adds nothing; hosts never see the notice for their own link.
- **UNVERIFIED:** whether WhatsApp's 2026 username feature changes what other members see. Keep the body as written until it is checked.

**5. Share buttons**

- The existing WhatsApp share (`wa.me/?text=`) stays. Add a Telegram share (`https://t.me/share/url?url=<url>&text=<text>`, both URL-encoded) to `share-buttons.tsx` and the mobile event and community screens, and a Telegram entry in screen 4.11. Keep copy link and the system share sheet.
- **"Share this week" for communities:** a button on the community page for hosts. It opens `wa.me/?text=` with up to three upcoming events, each as one line plus its short link, for example *"Bow River Run Club this week: Sunday 10K at Prince's Island, 9 am, 12 going. Join here: <link>"*. Text length stays under 1,000 characters; drop events from the end if it would not fit. No em dashes in the template.
- No Instagram Story card and no deferred deep link in phase 1.

**6. Host guidance** (help page, linked from the field's help text): turn on "Approve new members" in WhatsApp (off by default), use "Reset link" after the event window, and know that a forwarded link works for anyone who has it.

**7. Tests expected**

- Validation unit tests (`packages/validation`): each known host accepted; `http://`, `javascript:`, `data:`, look-alike hosts (`chat.whatsapp.com.evil.example`, `whatsapp.com.chat.example`), credentials, ports, over-long links and unknown hosts rejected; empty clears; both the event and community schemas.
- API end-to-end: the visibility matrix above, one case per row (attendee after the event yes; attendee before the event no; waitlisted, declined, cancelled and `no_show` no; blocked either way no (404); suspended no; host and co-host yes; cancelled event no; paid spot captured yes). Setting the link as a non-host is refused. Clearing it hides it at once.
- API: the link never appears in the public event page response, the link preview, Explore, notifications or email bodies (check the serialized payloads).
- Web and mobile: component or Storybook states for the notice sheet (WhatsApp and other text), the button, the host field with an error, and the share buttons (Telegram URL encoding of text with spaces, `&`, `#` and an apostrophe).
- Copy checks pass (`pnpm check:copy`); OpenAPI document regenerated.
- Manual checks on real phones, recorded in the PR: the WhatsApp and iMessage link card for an event; whether WhatsApp's in-app browser keeps a web session on the join page; Telegram share opens a contact picker.

**Should not be built:** unofficial WhatsApp libraries or any bot that joins consumer groups; reading group members or messages; an Outpost-run WhatsApp group per event; Facebook Groups or Messenger work; any copy that implies Outpost is connected to a group it cannot see.

## Open questions

Recorded in [open-questions.md](../open-questions.md#from-the-messaging-platform-proposal-2026-12-11).

## Sources

Read on 2026-12-11. Quotes are kept short. Page dates are given where the page shows one.

- WhatsApp Business Platform Groups API: `developers.facebook.com/documentation/business-messaging/whatsapp/groups/` (landing, `get-started`, `groups-messaging`, `error-codes`, `reference`, `pricing`). No page date shown.
- Pricing: `developers.facebook.com/documentation/business-messaging/whatsapp/pricing`; `whatsappbusiness.com/products/platform-pricing/`. The two disagree on the free entry point window length (7 days or 72 hours) and on free utility replies; the developer page is treated as current.
- Messaging limits, templates, display names, send messages, opt-in, registration: pages under `developers.facebook.com/documentation/business-messaging/whatsapp/`.
- Business policy, `whatsappbusiness.com/policy/` (last updated 2026-09-23); platform terms (effective 2026-09-23).
- WhatsApp Messaging Guidelines, `whatsapp.com/legal/messaging-guidelines` (last updated 2026-09-23); Terms of Service (effective 2021-01-04).
- WhatsApp help: click to chat (`faq.whatsapp.com/5913398998672934`), group invites (`3242937609289432`), join approval (`1110600769849613`), events in groups (`3313983622238973`); Communities page `whatsapp.com/communities/`.
- Cloud API overview, `developers.facebook.com/docs/whatsapp/cloud-api/overview`; Open Graph guide, `developers.facebook.com/docs/sharing/webmasters`.
- Meta developer community thread on the Groups API cap (unofficial): `developers.facebook.com/community/threads/1084199161066371/`.
- Discord: `docs.discord.com/developers/` (webhook, guild-scheduled-event, channel, topics/oauth2).
- Telegram: `core.telegram.org/bots/api` (partly read), `bots/features`, `api/links`.
- Facebook Graph API Event reference and changelog; Instagram sharing to Stories; Messenger send messages and m.me links, all under `developers.facebook.com/docs/`.
- **Not reachable on 2026-12-11:** `crtc.gc.ca` and `laws-lois.justice.gc.ca` (403), `support.signal.org` (403), Apple developer pages (titles only), WhatsApp's privacy and Communities FAQ pages. Everything this doc says about them is UNVERIFIED.

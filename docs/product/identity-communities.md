# Identity and cultural communities

*Last updated 2026-09-29. Status: **product decision made; legal design needs review before launch**. Nothing here is legal advice. Statements about the law are **UNVERIFIED** until an Alberta human-rights lawyer confirms them.*

## Why this matters

For many people, "finding your community" means finding **people who share their culture, faith, language or identity**:
- a Nigerian community night;
- a Muslim women's hike;
- a Filipino basketball league;
- a Punjabi-speaking seniors' walk;
- an LGBTQ+ board-game night;
- a new-to-Canada Arab moms' group.

These communities are a big part of Calgary. Most competitors serve them poorly or not at all. Outpost treats them as **a core way to find your community**, not an edge case.

## Two kinds of tag: "focused on" vs "only for"

| | **Focused on** (descriptive) | **Only for** (eligibility) |
|---|---|---|
| Meaning | "This event is centred on Nigerian culture", "Held in Punjabi", "Muslim-friendly (halal food, prayer break)" | "This event is for women only", "For Muslim women" |
| Who can join | Anyone. The tag describes the event and helps the right people find it. | Only people who say they meet the requirement |
| Examples | Nigerian community night, Diwali potluck, Arabic language exchange, halal food crawl | Muslim women's hike, women's-only climbing night, a newcomers-only welcome session |
| Legal risk | Low | Needs a legal basis (see below) |
| Launch status | **In the MVP** | **Designed now; launch gated on legal review.** Until then, hosts use **approval-required** events (below). |

**Most cultural events should be "focused on".** A Nigerian event is usually happy to welcome friends and the curious. Eligibility rules are for cases with a real reason, typically gender-specific events tied to religious practice or safety, or newcomer programs.

## How it works in the product

### Tags come from a curated list

- **Hosts pick from Outpost's managed list;** there are no free-text eligibility rules. A host can **request a new tag**, and Outpost reviews it.
- **Exclusion tags don't exist.** You can say who an event is *for*, never who it's *not for* ("no X").
- **Draft taxonomy (to refine with community input):**
  - **Culture and heritage:** African (Nigerian, Ghanaian, Ethiopian, Somali, ...), Caribbean, South Asian (Punjabi, Gujarati, Pakistani, Tamil, ...), Filipino, Chinese, Korean, Vietnamese, Latin American, Arab, Persian, Indigenous, Ukrainian, ...
  - **Faith:** Muslim, Christian, Sikh, Hindu, Jewish, Buddhist, interfaith; plus practice-friendly tags such as halal food, alcohol-free, prayer break.
  - **Language:** held in Punjabi, Tagalog, Arabic, Mandarin, Cantonese, Spanish, French, Urdu, Amharic, ...
  - **Identity:** women, men, LGBTQ+, non-binary-inclusive.
  - **Life stage:** newcomers, students, parents, 50+, young professionals.
  - **Modifiers:** "Allies welcome" and "Everyone welcome" to make openness explicit.

### Discovery

- Explore has a **"Communities"** browse by these clusters: "Find your people: Nigerian · Muslim · Punjabi-speaking · Newcomers · ...".
- Users can **privately** save identity interests during onboarding to shape Explore. For example: "Show me more: Nigerian community, Muslim-friendly, held in Yoruba". This is optional and never shown on the profile unless the user chooses to.
- Community pages carry the same tags. A "Calgary Nigerian Professionals" community is found the same way as a run club.

### "Only for" events (once legally cleared)

- The host picks an **eligibility tag** from the approved subset (legal review decides which categories and reasons are allowed).
- The event page says it plainly and positively: "**For Muslim women.** Held by Calgary Muslim Sisters' Hiking Club."
- The attendee **self-attests** when committing ("I confirm I'm eligible for this event"). **Outpost never verifies or infers religion, ethnicity or gender** and never asks for proof.
- The host can combine eligibility with **approval-required** and **verified-only**, and remove anyone who misrepresents themselves. This uses the normal report flow.
- These events are **shown only to people who could attend** only if legal review recommends it. Otherwise they're visible to everyone with the eligibility clearly stated, which is simpler and more transparent.

### Before legal clearance: approval-required events

Until eligibility rules are cleared, hosts of events like "Muslim women's hike" use:
- a **"focused on"** tag (Muslim, women);
- **approval required**, so the host personally approves each request, as the host of any private event could.

The host makes the decision, not a platform-wide filter.

## Privacy: this is sensitive personal information

Religion, ethnicity, gender identity and sexual orientation are **sensitive personal information** under Canadian privacy law (Alberta PIPA / PIPEDA).
- A user's **own** identity interests are:
  - **optional**;
  - **private by default**;
  - collected with **explicit consent** that states the purpose ("to show you communities and events");
  - **never shown to others unless the user makes them public**;
  - **never used for anything else** (no ads, no selling, no inference).
- They're stored separately, in a restricted table, encrypted at the application layer, with every access audit-logged (see [ADR 0008](../adr/0008-identity-tags-and-sensitive-data.md)).
- **Following** a community like "Calgary Muslim Sisters" reveals something sensitive too. Community membership lists can be set to **members-only** or **hidden** by the host, and each user can follow a community **privately**.
- Attending an identity-focused event appears on friends' Home **only if the user allows it** (the "go quietly" default can be set per tag category).

## Safety

Identity communities can attract harassment. Protections:
- Hosts can hide the exact location until approval or confirmation, require verified profiles, and hide member lists.
- **Hate and harassment reporting** is prioritized in moderation, with a fast path to suspend accounts.
- Tag misuse (for example an event tagged with a community in order to target it) is a reportable offence.
- Launch with a **community advisory group**: a few trusted hosts from different communities who review the tag list and moderation policy.

## Legal questions for the human-rights lawyer (before any "only for" launch)

1. Under the **Alberta Human Rights Act**, when may a private host restrict an event to a protected group (religion, gender, place of origin, ...)? Which exemptions or justifications apply (e.g. non-profit, religious or cultural organizations; ameliorative programs; a bona fide reasonable justification)? UNVERIFIED which exemptions exist.
2. Is **Outpost** (the platform) providing a service "customarily available to the public" in a way that makes it liable for hosts' eligibility rules? Does the host-decides model (curated tags + self-attestation + host approval) reduce that?
3. Is it better to show "only for" events to everyone (transparent) or only to eligible users?
4. What wording must the event page, the terms of service and the host agreement use?
5. Consent wording and retention rules for sensitive identity interests under Alberta PIPA.

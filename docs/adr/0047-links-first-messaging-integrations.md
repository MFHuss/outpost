# ADR 0047: Messaging platforms are integrated by links, not by bots

- **Status:** Accepted (Fahad accepted it on 2026-12-11)
- **Date:** 2026-12-11
- **Refines:** [social-model.md](../product/social-model.md) (no in-app chat) and [ADR 0013](0013-sign-in-methods-at-launch.md) (the open question of which provider sends texts). Full reasoning and sources: [messaging-platform-integrations.md](../product/messaging-platform-integrations.md).

## Context

Fahad asked on 2026-12-11 how existing groups, WhatsApp first, can use Outpost to create, share and invite to events, and to talk after a good event. Outpost has no in-app chat. Facts read from the vendors' pages on 2026-12-11:

- No supported way was found for an app to join, read or post into existing consumer WhatsApp groups. Unofficial clients and automation are against WhatsApp's guidelines and terms.
- The official Groups API only creates new groups for a business number on Cloud API, holds at most 8 participants, and cannot add people (invite link or join request only).
- WhatsApp's in-group Events have no public API or link.
- Click to chat and share links with prefilled text, and group invite links made by an admin, are supported.
- Discord has a full bot and scheduled-events API. Facebook's event endpoint refuses event creation.

## Decision

1. **Links first.** Outpost integrates with messaging platforms through share links, link cards and invite links that people and hosts paste. Outpost never joins, reads or posts into a consumer group.
2. **No unofficial WhatsApp tooling**, ever.
3. **After-event chat is a host-attached group link** on the event, shown **after the event ends, to people who attended only** (the recap permission rule; decided 2026-12-11). Outpost does not create the group through the Groups API, because of the 8 person cap, and because a business number in every group would make Outpost a chat operator.
4. **A small link type registry** (WhatsApp, Discord, Telegram, Signal) validates and labels links. No messaging connector exists until Outpost sends something itself.
5. **The WhatsApp Business Platform is a separate, later decision**, to be made with the SMS provider question in ADR 0013 (Fahad, 2026-12-11). Phase 3 of the plan. It needs Fahad to create a Meta business portfolio and complete verification.
6. **Web first for joining.** The public web page and email code sign-up are the join path from a shared link. No deferred deep link vendor at launch.
7. **Discord is links only.** No Discord connector is planned (Fahad, 2026-12-11). A later ADR can reopen it.

## Consequences

- Phase 1 needs no accounts and no new infrastructure: one event field, validation, a notice about phone numbers, and share buttons.
- Outpost cannot enforce blocks, suspensions or removals inside a WhatsApp group. The screens and host guidance say so.
- Outpost sends no WhatsApp messages in phase 1, so Canadian anti-spam law questions stay small. They remain **for legal review** (the law's text was not reachable on 2026-12-11).
- The product cannot turn group replies into RSVPs, or show who joined the group.
- If Meta lifts the 8 person cap, this ADR stays: the second reason (Outpost running chats) still holds.

## Alternatives considered

- **Outpost creates an after-event group by API:** capped at 8, cannot add people, and needs a business number in every group.
- **A bot or unofficial client inside existing groups:** against WhatsApp's rules and puts users' numbers at risk of bans. Ruled out.
- **Start Meta business verification now:** no phase 1 feature needs it, and it ties up Fahad's time. Revisit with the SMS decision.
- **No WhatsApp work at all:** leaves the main way people already share plans in Calgary unsupported, and the work in phase 1 is small.

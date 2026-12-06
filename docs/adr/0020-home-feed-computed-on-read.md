# ADR 0020: The Home feed is computed when it is read

- **Status:** Proposed (implemented in M4 code; awaiting confirmation)
- **Date:** 2026-09-30

## Context

Home (2.1) shows friends' plans, events from followed communities, announcements, "open to plans" notes and recaps, in time order, and it ends ("You're all caught up"). Feeds are usually built either by writing into each follower's feed when something happens (fan-out on write) or by querying when the feed is opened (fan-out on read).

## Decision

Query on read. `GET /v1/home` runs a handful of bounded queries (friends' upcoming participations that are visible to the viewer, upcoming events in followed communities, recent announcements, active "open to plans" notes), merges them in time order and applies blocks and attendance visibility in the same pass. "Popular this week" and related communities are live queries too. There is no feed table.

## Consequences

- Privacy changes (going quietly, a block, leaving a community) apply on the next load, with no stale feed rows to clean up.
- Each Home load costs several indexed queries. That is fine at Calgary launch volume; the shape of the response does not change if this later moves to a precomputed feed.
- No ranking: the feed is chronological by design ([social-model.md](../product/social-model.md)).

## Alternatives considered

- **Fan-out on write into a `feed_items` table.** Faster reads at scale, but every privacy rule would have to be applied twice (on write and when it changes), and deleted or hidden items would linger until cleaned up.
- **A cache in front of the computed feed.** Not needed yet; easy to add per viewer with a short TTL.

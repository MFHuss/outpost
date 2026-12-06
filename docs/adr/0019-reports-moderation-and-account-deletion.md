# ADR 0019: Reports, moderation roles and account deletion

- **Status:** Proposed (implemented in M4/M5 code; awaiting confirmation)
- **Date:** 2026-09-30
- **Related:** [ADR 0008](0008-identity-tags-and-sensitive-data.md)

## Context

Events between strangers need a way to report people and content, people who can act on reports, and a record of what they did. The [build plan](../build-plan.md#founding-host-release-proposed) proposes pulling a minimum safety set ahead of the founding-host release. People also need to be able to delete their account (9.8) without breaking other people's history (an event they hosted, a community they ran).

## Decision

- **Roles live in the database.** `user_roles` holds `moderator` and `admin`; a guard checks them on every `/v1/admin` route. Roles are granted with a CLI (`admin:role`) run against the database, not through the app, so there is no self-service path to them.
- **Reports are prioritised, not first in, first out.** Hate and safety reports sort first, then everything else by age. The queue shows how many open reports each target has. A person can file at most 20 reports a day. Each new report emails the operator address.
- **Every moderation action is recorded twice.** `moderation_actions` keeps the moderator, the target, the action (dismiss, warn, remove content, suspend, restore) and a note; the append-only `audit_log` gets an entry too. Looking up a user from the console is also audited.
- **Moderators act; admins also decide tags.** Approving or declining a tag request changes the shared taxonomy, so it is admin-only.
- **Account deletion purges and anonymises.** Deleting removes the profile, photos, saves, friendships, crews, private identity interests and push tokens; replaces the email and Cognito subject with placeholders so the row cannot sign in or be found; cancels the person's upcoming hosted events (attendees are told) and their own upcoming spots; archives communities where they were the only host; and keeps past participation rows, shown as "Former member", so counts on past events stay true. Moderation records about the account are kept.

## Consequences

- An operator must run a command to make the first moderator. That is intended.
- Reports and moderation work before payments do, which supports the founding-host proposal.
- Keeping moderation records after deletion needs a sentence in the privacy policy (part of the legal review).
- Retention periods for moderation records are not set yet ([open questions](../open-questions.md)).

## Alternatives considered

- **Cognito groups for roles.** Keeps roles in the identity provider, but the API would trust a token claim for the most powerful actions, and local mode would need a parallel mechanism.
- **Hard-delete the user row.** Simplest, but breaks foreign keys on events, participations and moderation history, or cascades away other people's data.
- **A third-party trust-and-safety tool.** Worth revisiting at scale; at launch volume a small console is enough.

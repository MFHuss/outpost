# Route authorization inventory

*As of 2026-12-11. Closes SOC-APP-15 ([gaps.md](gaps.md)). Controls: CC6.1, CC8.1 ([control-matrix.md](control-matrix.md)).*

Every HTTP route the API serves and who may call it. The table is compared with the application by a test (`apps/api/src/route-inventory.spec.ts`, run with the API unit tests in CI). The test fails when a route has no row, when a row's access rule no longer matches the code, and when a row has no route, so an accidental `@Public()` or a new unguarded route is visible in the diff of the pull request that adds it. It also fails for a route that has `@Roles()` without `@UseGuards(RolesGuard)`, because the role would not be enforced.

**Changing the table.** Add or edit the row in the same pull request as the route. The test prints the exact rows to paste. A reviewer reads the access column: it is the decision.

## Access rules

- **public:** no token needed (`@Public()`). The public routes are the health probes, the city and tag lists (`GET /v1/cities`, `GET /v1/tags`: reference data), the age waitlist (`POST /v1/onboarding/age-waitlist`: for people refused at the 18+ check, who have no account), the payment webhook (authenticated by its signature), the venue answer links (`POST /v1/venue-links/*`: a venue has no account; each call carries a random single-booking token that is checked against its stored hash, can be revoked, and expires, [ADR 0049](../adr/0049-venue-booking-requests.md)) and the local sign-in helper.
- **optional:** works signed out; a valid token for an active account is recognised so the page can show the viewer's own state (`@OptionalAuth()`). A bad or missing token means anonymous, never an error.
- **signed in (active account):** the default. `AuthGuard` is global, so a route with no decorator needs a valid token and an `active` account. Accounts that are pending onboarding, suspended or deleted are refused.
- **signed in, including people still onboarding:** `@AllowPendingOnboarding()`; only the age check and `GET /v1/me`.
- **role:** `@Roles()` with `@UseGuards(RolesGuard)`. Roles are read from the database on each request ([ADR 0004](../adr/0004-auth-cognito.md)). An admin can do anything a moderator can.
- **Rate limits** are separate: every route has the default 120 requests a minute per person (per address when signed out) except the health checks; tighter limits are set per route in the code.

## Routes

| Route | Access |
|---|---|
| `DELETE /v1/communities/:slug/announcements/:id` | signed in (active account) |
| `DELETE /v1/communities/:slug/members/:username` | signed in (active account) |
| `DELETE /v1/communities/:slug/membership` | signed in (active account) |
| `DELETE /v1/events/:id/participation` | signed in (active account) |
| `DELETE /v1/events/:id/venue-booking` | signed in (active account) |
| `DELETE /v1/me/crews/:id` | signed in (active account) |
| `DELETE /v1/me/blocks/:id` | signed in (active account) |
| `DELETE /v1/me/crews/:id/members/:username` | signed in (active account) |
| `DELETE /v1/me/open-to-plans` | signed in (active account) |
| `DELETE /v1/me/payment-methods/:id` | signed in (active account) |
| `DELETE /v1/me/private-interests` | signed in (active account) |
| `DELETE /v1/me/push-tokens/:token` | signed in (active account) |
| `DELETE /v1/people/:username/block` | signed in (active account) |
| `DELETE /v1/people/:username/mute-invites` | signed in (active account) |
| `DELETE /v1/people/:username/save` | signed in (active account) |
| `DELETE /v1/recaps/:id` | signed in (active account) |
| `GET /health` | public |
| `GET /health/ready` | public |
| `GET /v1/admin/recaps/:id/photo` | role: moderator or admin |
| `GET /v1/admin/reports` | role: moderator or admin |
| `GET /v1/admin/tag-requests` | role: moderator or admin |
| `GET /v1/admin/users` | role: moderator or admin |
| `GET /v1/admin/vendors` | role: admin |
| `GET /v1/cities` | public |
| `GET /v1/communities` | optional (anonymous allowed, signed-in viewer recognised) |
| `GET /v1/communities/:slug` | optional (anonymous allowed, signed-in viewer recognised) |
| `GET /v1/communities/:slug/members` | signed in (active account) |
| `GET /v1/communities/:slug/recaps` | signed in (active account) |
| `GET /v1/communities/:slug/related` | optional (anonymous allowed, signed-in viewer recognised) |
| `GET /v1/communities/hosting` | signed in (active account) |
| `GET /v1/communities/mine` | signed in (active account) |
| `GET /v1/events/:id/invitable` | signed in (active account) |
| `GET /v1/events/:id/manage` | signed in (active account) |
| `GET /v1/events/:id/payment/cancel-impact` | signed in (active account) |
| `GET /v1/events/:id/payment/cancel-preview` | signed in (active account) |
| `GET /v1/events/:id/payment/me` | signed in (active account) |
| `GET /v1/events/:id/people` | signed in (active account) |
| `GET /v1/events/:id/recaps` | signed in (active account) |
| `GET /v1/events/by-slug/:slug` | optional (anonymous allowed, signed-in viewer recognised) |
| `GET /v1/events/by-slug/:slug/calendar.ics` | optional (anonymous allowed, signed-in viewer recognised) |
| `GET /v1/explore` | optional (anonymous allowed, signed-in viewer recognised) |
| `GET /v1/explore/for-you` | signed in (active account) |
| `GET /v1/explore/popular` | optional (anonymous allowed, signed-in viewer recognised) |
| `GET /v1/home` | signed in (active account) |
| `GET /v1/me` | signed in, including people still onboarding |
| `GET /v1/me/crews` | signed in (active account) |
| `GET /v1/me/payment-methods` | signed in (active account) |
| `GET /v1/me/payout-account` | signed in (active account) |
| `GET /v1/me/payouts` | signed in (active account) |
| `GET /v1/me/people` | signed in (active account) |
| `GET /v1/me/plans` | signed in (active account) |
| `GET /v1/me/policies` | signed in (active account) |
| `GET /v1/me/privacy` | signed in (active account) |
| `GET /v1/me/private-interests` | signed in (active account) |
| `GET /v1/me/recaps` | signed in (active account) |
| `GET /v1/me/settings` | signed in (active account) |
| `GET /v1/media/:id` | signed in (active account) |
| `GET /v1/notifications` | signed in (active account) |
| `GET /v1/notifications/unread-count` | signed in (active account) |
| `GET /v1/payments/config` | public |
| `GET /v1/people/:username` | signed in (active account) |
| `GET /v1/series/:id` | signed in (active account) |
| `GET /v1/tags` | public |
| `GET /v1/venues/search` | signed in (active account) |
| `PATCH /v1/admin/vendors/:id` | role: admin |
| `PATCH /v1/communities/:slug` | signed in (active account) |
| `PATCH /v1/communities/:slug/members/:username` | signed in (active account) |
| `PATCH /v1/events/:id` | signed in (active account) |
| `PATCH /v1/events/:id/participation` | signed in (active account) |
| `PATCH /v1/me/crews/:id` | signed in (active account) |
| `PATCH /v1/me/privacy` | signed in (active account) |
| `PATCH /v1/me/profile` | signed in (active account) |
| `PATCH /v1/me/settings` | signed in (active account) |
| `PATCH /v1/series/:id` | signed in (active account) |
| `POST /local-auth/token` | public [only when AUTH_MODE=local] |
| `POST /v1/admin/reports/:id/actions` | role: moderator or admin |
| `POST /v1/admin/tag-requests/:id` | role: admin |
| `POST /v1/admin/users/:id/restore` | role: moderator or admin |
| `POST /v1/admin/users/:id/suspend` | role: moderator or admin |
| `POST /v1/admin/vendors` | role: admin |
| `POST /v1/communities` | signed in (active account) |
| `POST /v1/communities/:slug/announcements` | signed in (active account) |
| `POST /v1/communities/:slug/membership` | signed in (active account) |
| `POST /v1/communities/:slug/requests/:username/approve` | signed in (active account) |
| `POST /v1/communities/:slug/requests/:username/decline` | signed in (active account) |
| `POST /v1/events` | signed in (active account) |
| `POST /v1/events/:id/cancel` | signed in (active account) |
| `POST /v1/events/:id/invite-link` | signed in (active account) |
| `POST /v1/events/:id/invites` | signed in (active account) |
| `POST /v1/events/:id/participation` | signed in (active account) |
| `POST /v1/events/:id/payment/fix` | signed in (active account) |
| `POST /v1/events/:id/publish` | signed in (active account) |
| `POST /v1/events/:id/recaps` | signed in (active account) |
| `POST /v1/events/:id/requests/:participationId/approve` | signed in (active account) |
| `POST /v1/events/:id/requests/:participationId/decline` | signed in (active account) |
| `POST /v1/events/:id/venue-booking` | signed in (active account) |
| `POST /v1/events/:id/venue-booking/preview` | signed in (active account) |
| `POST /v1/me/crews` | signed in (active account) |
| `POST /v1/me/crews/:id/members` | signed in (active account) |
| `POST /v1/me/delete-account` | signed in (active account) |
| `GET /v1/me/data-export` | signed in (active account) |
| `POST /v1/me/data-export` | signed in (active account) |
| `POST /v1/me/data-export/download` | signed in (active account) |
| `DELETE /v1/me/data-export` | signed in (active account) |
| `POST /v1/me/payment-methods` | signed in (active account) |
| `POST /v1/me/payment-methods/:id/default` | signed in (active account) |
| `POST /v1/me/payment-methods/setup` | signed in (active account) |
| `POST /v1/me/payout-account/onboarding` | signed in (active account) |
| `POST /v1/me/payout-account/refresh` | signed in (active account) |
| `POST /v1/me/policies` | signed in (active account) |
| `POST /v1/me/push-tokens` | signed in (active account) |
| `POST /v1/media` | signed in (active account) |
| `POST /v1/media/:id/complete` | signed in (active account) |
| `POST /v1/notifications/read` | signed in (active account) |
| `POST /v1/onboarding/age-waitlist` | public |
| `POST /v1/onboarding/date-of-birth` | signed in, including people still onboarding |
| `POST /v1/payments/:id/fake/complete-action` | signed in (active account) |
| `POST /v1/payments/:id/refresh` | signed in (active account) |
| `POST /v1/payments/fake/complete-onboarding` | signed in (active account) |
| `POST /v1/payments/fake/confirm-setup` | signed in (active account) |
| `POST /v1/payments/webhook` | public |
| `POST /v1/people/:username/block` | signed in (active account) |
| `POST /v1/people/:username/mute-invites` | signed in (active account) |
| `POST /v1/people/:username/save` | signed in (active account) |
| `POST /v1/recaps/:id/take-me-out` | signed in (active account) |
| `POST /v1/reports` | signed in (active account) |
| `POST /v1/series/:id/pause` | signed in (active account) |
| `POST /v1/series/:id/resume` | signed in (active account) |
| `POST /v1/tag-requests` | signed in (active account) |
| `POST /v1/venue-links/answer` | public |
| `POST /v1/venue-links/flag` | public |
| `POST /v1/venue-links/view` | public |
| `POST /v1/venue-links/withdraw` | public |
| `POST /v1/venues` | signed in (active account) |
| `PUT /v1/events/:id/chat-link` | signed in (active account) |
| `PUT /v1/events/:id/feedback` | signed in (active account) |
| `PUT /v1/events/:id/photos` | signed in (active account) |
| `PUT /v1/me/interests` | signed in (active account) |
| `PUT /v1/me/open-to-plans` | signed in (active account) |
| `PUT /v1/me/private-interests` | signed in (active account) |
| `PUT /v1/me/profile` | signed in (active account) |

Notes:

- `POST /v1/payments/fake/confirm-setup`, `POST /v1/payments/:id/fake/complete-action` and `POST /v1/payments/fake/complete-onboarding` need a signed-in user like any route, and the code refuses them (403 `fake_provider_only`) unless the payment provider is the local fake, so they do nothing in staging or prod.
- `GET /v1/payments/config` is public: it returns only whether payments are on, the provider name, the service fee rate and the currency, nothing about any person.
- `POST /v1/payments/webhook` is public because Stripe cannot sign in; it is authenticated by the webhook signature over the raw body ([payments architecture](../architecture/payments.md)).
- `POST /local-auth/token` exists only when `AUTH_MODE=local`, which configuration refuses outside `APP_ENV=local`.
- `GET /health` and `GET /health/ready` are the load balancer and deploy probes. They return no data.

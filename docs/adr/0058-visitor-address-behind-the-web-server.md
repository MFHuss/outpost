# ADR 0058: The visitor's address behind the web server, signed with a shared secret

- **Status:** Proposed (awaiting Fahad's confirmation)
- **Date:** 2026-12-16
- **Refines:** security review API-1 in [review-2026-12.md](../security/review-2026-12.md) (the part left open after T01), bug B091.

## Context

The web app never lets the browser call the API: pages, server actions and the calendar download call it from the Next.js server on Vercel (`apps/web/src/lib/api.ts`). So the API's load balancer sees Vercel's outgoing addresses, not the visitor's. Since T01 the API trusts one proxy hop (the load balancer), so `req.ip` is that Vercel address. As of 2026-12-16 three things keyed on it:

- the throttle for signed-out requests (`auth/throttle.ts`, 120 a minute per route by default, 5 a minute on the age waitlist);
- the refused-token limiter (30 bad tokens a minute per address, SOC-APP-25);
- the `clientIp` field on every request log line.

All signed-out web visitors served from one Vercel address therefore share one bucket, and a burst of bad tokens from one visitor slows everyone else on that address. How many outgoing addresses Vercel's functions use is UNVERIFIED.

The mobile app calls the API directly, so its address is already the phone's.

## Decision

**One optional shared secret, `VISITOR_ADDRESS_SECRET`, at least 32 characters, known to the web server and the API.** Unset or empty on either side, nothing changes: the web sends no header and the API ignores one.

**The web server signs the visitor's address on every server-side call.** It adds

```
x-outpost-visitor: v1;<address>;<unix seconds>;<HMAC-SHA256, base64url>
```

where the HMAC, keyed with the secret, covers a purpose label (`outpost-visitor-v1`), the environment, the HTTP method, the path with its query string, the address and the timestamp, one per line. The environment is the API's `APP_ENV`, given to the web server as `VISITOR_ADDRESS_ENV` (required with the secret), so a header made for dev is refused by staging even if the two ever share a secret. Only the HMAC travels; the secret never leaves either server. `serverApi()` adds it through an `openapi-fetch` middleware; the calendar route, which uses `fetch` directly, adds it through `visitorHeaders()`.

**Where the web server gets the address from.** Only from Vercel's `x-real-ip` request header, and only when the process runs on Vercel (`VERCEL=1`). Vercel's documentation says it sets `x-real-ip` (and `x-forwarded-for`) to the connecting client's address and overwrites any value the client sent, to prevent spoofing: UNVERIFIED, from memory, not checked against the docs on 2026-12-16. Vercel names two exceptions (UNVERIFIED, not read here) where `x-real-ip` is not the visitor's own connection: an Enterprise "Trusted Proxy" set-up, and a proxy placed in front of Vercel (then the header names the proxy, or carries what the proxy passed on). Neither applies to Outpost as of 2026-12-16; adding either means revisiting this. A local file written by `vercel env pull` may contain `VERCEL=1` (UNVERIFIED), which would make `next dev` read `x-real-ip` from whoever calls it; the secret must stay out of local files for that reason. `X-Forwarded-For` is never read, because a visitor can write it and its format depends on the proxies in between. The value must be one plain IPv4 or IPv6 address (no list, port or zone). Anywhere else (a laptop, `next start`, the browser tests) nothing trustworthy names the visitor, so nothing is sent and the API keeps using the source address.

**The API checks, and on any doubt ignores.** `apps/api/src/common/client-address.ts`:

- the secret must be set, the header a single value of exactly four parts with version `v1`;
- the address must be a plain IP address;
- the timestamp within 300 seconds of the API's clock, either way (clock skew between Vercel and AWS);
- the HMAC, recomputed over the API's own `APP_ENV` and this request's method and path (Express `originalUrl`), compared with `timingSafeEqual`.

Any failure means the header is ignored and the source address is used. A request is never refused because of the header. The secret is trimmed on both sides, so a pasted newline does not switch it off or change it.

**Mistakes show.** When a header is present but refused, the API logs one warning naming only the reason: `shape` (format, version, address), `time` (outside the 5 minutes) or `signature` (wrong secret, wrong environment, or a path changed on the way). Never the header, the address or the signature. At most one warning per reason per minute per API task; the next one says how many were skipped, so nobody can fill the logs by sending bad headers. With no secret set on the API nothing is logged, as before.

**One helper answers "who is calling".** `clientAddress(req)` works the answer out once per request (cached on the request object) and the throttle key, the refused-token limiter and the `clientIp` log field all use it, so they cannot disagree. A log line whose address came from the header also has `clientIpVia: "web"`.

**IPv6 counts per /64.** Rate-limit keys use the IPv4 address, or the /64 an IPv6 address is in (one home or phone usually gets a whole /64), for the visitor's address and the source address alike. An IPv4-mapped IPv6 address counts as IPv4. `clientIp` keeps the full address. The cost: an office or campus IPv6 network is often a single /64, so everyone on it now shares one limit, just as everyone behind one IPv4 address already did.

**No new place holds the address.** The header is redacted in the API's request logs (`REDACT_PATHS`) and in the WAF's logs (`redacted_fields`). `clientIp` already held an address; it now holds the visitor's rather than Vercel's, under the same 90 day retention ([ADR 0042](0042-log-retention-immutability-and-backups.md)). Nothing is stored in the database. OpenTelemetry's HTTP instrumentation does not record arbitrary request headers unless configured to (UNVERIFIED for the locked version; `instrumentation.ts` does not configure it).

**Terraform** declares the secret per environment in three steps (`visitor_address_secret = off | created | on` in `envs/dev`, `envs/staging` and `envs/prod`): `created` makes the empty secret with no consumer, so an empty value never stops a task; the value goes in by hand, and into Vercel; `on` hands it to the API task. To stop using it, go back to `created`, not `off`: removing the secret starts its recovery window (up to 30 days), during which a secret of the same name cannot be created again. The value never enters Terraform state.

**Dev and staging on Vercel.** Both are deployed as Vercel previews (`deploy.yml`), and as of 2026-12-16 a Vercel project has one Preview variable set unless custom environments are available on the plan (UNVERIFIED). So with one Preview set, dev and staging previews get the same `VISITOR_ADDRESS_SECRET`, `VISITOR_ADDRESS_ENV` and `API_URL`, and one secret per environment cannot be kept on the web side. What that means: every preview deployment signs for the one API named in the Preview set, which is correct for that API. Signing the environment keeps a header made for one API from working on the other if the APIs are given the same secret. The remaining risk is the same as for any captured header: it works on the same method and path for 5 minutes. A change to a Vercel variable takes effect only in a new deployment.

### Threats considered

- **A visitor forges the header.** Without the secret they cannot produce the HMAC; the API falls back to their source address (for a browser through Vercel, Vercel's address, as today).
- **The browser or the mobile app calling the API directly.** Same: they do not have the secret, so a header they send is ignored and they are counted on their own address. CORS is not part of the defence (the API's CORS setup reflects requested headers for allowed origins); the HMAC is.
- **Replay.** A captured value works only against the same environment, for the same method and path, from any source, for at most five minutes, and only shifts which bucket a request counts against. Capturing one needs the web-to-API traffic (TLS) or a log that holds the header (redacted). No nonce store: per-task memory would not stop a replay against another task.
- **A visitor choosing their own address through the web server.** Only possible if Vercel passes a client-supplied `x-real-ip` through, which is what the UNVERIFIED point above is about. Check on staging before turning it on in prod (infra/README.md step 7).
- **Pages shared between visitors, build time.** Every API call from the web uses `cache: 'no-store'`, and `serverApi()` reads cookies before headers, so a page that calls the API is rendered per request and never at build time. The header is computed per call.

## What stays limited per web server until the WAF decision

The WAF's rate rule (`infra/modules/waf`, 2000 requests per 5 minutes per source address, blocked with a 403) still counts Vercel's addresses. All web traffic leaving one Vercel address together, signed in or not, shares that budget: about 6.7 API calls a second, so a busy shared event link can block every web visitor on that address for up to five minutes. Phones and anyone calling the API directly are counted on their own addresses.

Two ways to change that, both the owner's decision, neither built:

1. **A static header the WAF trusts.** WAF cannot check an HMAC, only match a fixed value. A `scope_down_statement` on the rate rule (or a second, higher rule) would treat requests carrying a header with that value as the web server's. The value would be a literal in the web ACL, so it sits in Terraform state and plan output, and anyone who learns it can skip the per-address limit. Using `ForwardedIPConfig` to rate-limit on a forwarded address has the same problem: WAF cannot tell a forged one from the web server's.
2. **Fixed outgoing addresses for the web host.** If the web server leaves from known addresses (a Vercel add-on, or hosting the web app in AWS), the WAF can give an IP set of those addresses its own, higher limit. Whether Vercel offers fixed outgoing addresses on the plan in use, and at what price, is UNVERIFIED.

Until then, `waf_rate_limit_per_5_minutes` (already a per-environment variable) can be raised if the web is blocked.

## Consequences

- With the secret set, signed-out web visitors get their own throttle buckets and refused-token counts, and `clientIp` names the visitor; investigations can tell a relayed address by `clientIpVia`.
- The secret is one more value to rotate by hand; rotating means a short window where the two sides disagree and limits fall back to the source address (never an error).
- The scheme depends on Vercel's `x-real-ip` being trustworthy (UNVERIFIED). If it is not, the cost is that visitors could pick the address their signed-out web requests count against; the source-address fallback for everything else is unchanged.
- A move off Vercel needs a new trusted source in `platformVisitorAddress`, or nothing is sent.

## Alternatives

- **Trust two proxy hops for the web server's requests** (the security review's first suggestion). `X-Forwarded-For` as Vercel sends it to the API is not something the API can tell apart from a client's own header, so any caller could pick its address.
- **Forward the address without a signature.** Same problem.
- **A static shared header value instead of an HMAC.** Simpler, but the value itself would travel on every request and be good forever if it leaked from a log.
- **mTLS or signed requests at the load balancer.** More moving parts than the problem needs, and Vercel's client-certificate support is UNVERIFIED.
- **Rely on the WAF rate rule alone** (the review's second suggestion). It counts the same Vercel addresses, so it has the same flaw.

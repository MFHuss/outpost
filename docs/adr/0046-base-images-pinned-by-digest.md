# 0046. Base images pinned by digest

- **Status:** Proposed (2026-12-11), awaiting Fahad's confirmation
- **Related:** [ADR 0035](0035-calgary-time-and-stale-time-zone-data.md), [ADR 0041](0041-security-scanning-in-ci.md); SOC-APP-03 in [gaps.md](../compliance/gaps.md); security review INF-16

## Context

The API image started `FROM node:22.23.5-slim`, a tag that the Node project can move without a change in this repository. The first scan (2026-12-11) found Debian packages in that base behind on security updates, and the npm CLI that ships in it (never run by the API) carried 31 findings.

## Decision

1. Every `FROM` line for the Node base in `apps/api/Dockerfile` is `node:<tag>@sha256:<digest>`, using the digest of the multi-architecture index so the same line builds for amd64 (CI scans) and arm64 (ECS). The tag stays in front of the digest so Dependabot's Docker updates (monthly, `.github/dependabot.yml`) bump both and a person can read the version.
2. The tag must still equal `.nvmrc` plus `-slim`. The check in `ci.yml` strips the digest before comparing, fails if the digest is missing, and runs the time zone check ([ADR 0035](0035-calgary-time-and-stale-time-zone-data.md)) on the pinned image.
3. The final stage runs `apt-get upgrade` and removes the package lists in the same layer, so Debian fixes published after the base was built are picked up at build time. This makes the build depend on the Debian mirrors when it runs; the image is identified by its own digest in ECR, not by the build inputs. If reproducible builds matter more later, drop the upgrade and rely on the monthly base bump.
4. npm, npx and corepack are removed from the final stage. Build stages keep them; the Prisma CLI for the `migrate` target is installed in a build stage and copied in.
5. Downloads in the Dockerfile carry a checksum (the RDS CA bundle uses `ADD --checksum`). AWS replaces that bundle from time to time; a failing build is the signal to review the new file and update the checksum.

## Consequences

- A base image change is a reviewed pull request, not something that happens between two builds.
- The `.trivyignore.yaml` entries for the base image and the npm CLI are gone.
- A new Debian security release shows up in the next build without a Dockerfile change, but a failed `apt-get update` fails the build.

## Alternatives

- **Tag only:** what we had; it moves silently.
- **Distroless or Alpine base:** a smaller surface, but a different libc and no `apt`; not worth the change for the Node and Prisma engines used here (UNVERIFIED for Prisma on musl in this setup).
- **Moving to Node 22.24.0** (published 2026-12-09): not needed, because `apt-get upgrade` cleared the Debian findings. Dependabot will propose it.

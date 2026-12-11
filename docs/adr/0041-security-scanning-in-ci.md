# 0041. Security scanning in CI: Semgrep, Trivy, SBOMs and Dependabot

- Status: Proposed (2026-12-11; awaiting Fahad's confirmation)
- Related: [0025](0025-ci-roles-detection-and-database-roles.md), [0040](0040-soc2-readiness-programme.md)

## Context

Before this decision CI ran builds, tests, linting, a secret scan (gitleaks) and an infrastructure scan (checkov), but nothing looked for vulnerable dependencies, vulnerable packages in the API image, or insecure code patterns, and no inventory of what ships existed. The security review listed a dependency audit as not done (INF-22, WEB-12). SOC 2 change management and vulnerability management criteria (CC7.1, CC8.1) expect all three.

The repository is private for now and will be public ([0015](0015-public-repository.md)). GitHub's own code scanning (CodeQL) and dependency review need GitHub Advanced Security on a private repository, which is paid (UNVERIFIED as to current pricing).

## Decision

A new workflow, `.github/workflows/security.yml`, runs on every pull request, every push to `main`, and weekly:

- **SAST: Semgrep OSS** (community rules `p/default`, `p/owasp-top-ten`, `p/github-actions`, `p/dockerfile`), installed from PyPI at an exact version, with metrics off and no account. Findings of ERROR severity fail the build. Paths left out are in `.semgrepignore` with reasons; a rule is switched off only with a comment naming its ticket.
- **Dependencies: Trivy** scans the lockfile (and the Dockerfile for misconfigurations). HIGH and CRITICAL findings that have a fixed version fail the build.
- **Image: Trivy** scans the API runtime image (built for amd64 from the same Dockerfile and lockfile; the deployed image is arm64) for vulnerable OS and Node packages and for secrets.
- **SBOMs:** a CycloneDX SBOM of the source tree and one of the API image on every run, kept as artifacts for 90 days and filed with each release's evidence.
- **Accepted risk** goes in `.trivyignore.yaml`, each entry with a statement and an `expired_at` date at most 90 days out, after which the build fails again. The first scan (2026-12-11) found 59 findings; all are recorded there with tickets SOC-APP-01 to SOC-APP-03, including two CRITICAL Next.js advisories that must be fixed before any deploy.
- **Trivy runs from its official image pinned by digest**, not through a third-party action, so a compromised action tag cannot change what runs.
- **Dependabot** gains npm (monthly, minor and patch grouped, majors ignored), Docker base images and Terraform providers, next to the existing GitHub Actions updates. Dependabot security updates are a repository setting to turn on (listed in `docs/compliance/gaps.md`).
- The three scan jobs are required status checks in the `main` ruleset ([0044](0044-evidence-collection-and-repository-controls.md)).

## Consequences

- A new HIGH advisory against an unchanged dependency fails the next run, including the weekly one. Someone has to fix it or record it, with an expiry, within the vulnerability timelines in the secure development policy.
- Scans add a few minutes per pull request; the image job reuses the GitHub Actions cache.
- Results are in job logs and artifacts, not GitHub's Security tab. Once the repository is public, CodeQL and SARIF upload become free (UNVERIFIED) and can be added.
- The Trivy vulnerability database is downloaded on each run (cached). An outage of its mirror fails the jobs; re-run.

## Alternatives considered

- **CodeQL and dependency review.** Free only on public repositories. Add when the repository goes public.
- **Snyk or Socket.** Good results, but paid beyond small free tiers and another vendor with repository access.
- **Grype and Syft.** Equivalent to Trivy; one tool for vulnerabilities, misconfigurations and SBOMs is simpler.
- **`pnpm audit`.** Covers the lockfile only, not the image, and has no expiry mechanism for accepted risks.

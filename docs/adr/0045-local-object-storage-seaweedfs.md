# 0045. Local object storage: SeaweedFS instead of MinIO

- Status: Proposed (2026-12-11; awaiting Fahad's confirmation)
- Related: [0018](0018-photo-uploads-and-moderation.md), [0003](0003-backend-stack.md)

## Context

`docker-compose.yml` ran MinIO (`minio/minio:latest`, `minio/mc:latest`) as the local stand-in for the S3 media bucket. On 2026-12-11 `pnpm db:up` failed on a fresh machine: Docker Hub answers "pull access denied ... repository does not exist" for `minio/minio`, and the Docker Hub API returns 404 for both repositories. The upstream `minio/minio` GitHub repository is archived (last push 2026-04-24, last release `RELEASE.2025-10-15T17-29-55Z`), and `quay.io/minio/minio` needs authentication from here. We did not find an official statement from MinIO about where images are published now, so the registry and support status are **UNVERIFIED** against MinIO's own docs. Either way, an archived project is not something to build the local environment on.

The local store needs: an S3-compatible endpoint on port 9000, path-style addressing, presigned PUT from the browser (with CORS), a bucket `outpost-media`, and anonymous read of the `public/` prefix only (`uploads/` stays private, as in ADR 0018).

## Decision

Use **SeaweedFS** (Apache 2.0, active releases; 4.57 published 2026-12-07), image `chrislusf/seaweedfs:4.57`, pinned to a version tag.

- `storage` runs `weed server -s3` (master, volume, filer and S3 gateway in one container) with S3 on port 9000 and data in the `storage-data` volume.
- Credentials and anonymous access live in `docker/seaweedfs-s3.json`: the existing local key pair keeps working, and an `anonymous` identity may only `Read:outpost-media/public/*`.
- `storage-init` runs `weed shell` to create the bucket, then exits.
- The API needs one change: the S3 client sets `requestChecksumCalculation: 'WHEN_REQUIRED'`. Without it the AWS SDK signs a CRC32 of an empty body into presigned PUT URLs and SeaweedFS rejects the upload with `BadDigest`. The option is a no-op for what AWS S3 needs here, but that is **UNVERIFIED** against a real bucket until we have an AWS account.
- Env var names, ports and URLs are unchanged, so `.env` files do not need editing. The MinIO console on 9001 is gone.

## Consequences

- Fresh machines can run `pnpm db:up` again. Anyone with an old `storage-data` volume from MinIO should run `docker compose down -v` once; the data is only local test photos.
- The stand-in differs from S3 in places we do not exercise (policy, lifecycle, versioning). Behaviour that matters for production (the quarantine prefix, CloudFront's `/public` origin path) is still proven in AWS, not here.
- SeaweedFS's first start takes about 15 seconds before the bucket exists; the healthcheck and `depends_on` cover this.
- Pinned to 4.57, so upgrades are deliberate.

## Alternatives

- **MinIO from another registry.** The project is archived and no maintained official image source was confirmed. Rejected.
- **A community MinIO fork or RustFS** (Apache 2.0, MinIO-compatible, very active). Newer and moving fast, with less track record. Reasonable to revisit.
- **Garage.** Mature and small, but anonymous read of one prefix needs its website mode and a separate layout and key bootstrap, which means more init code.
- **LocalStack S3.** Heavier, and its licensing and account requirements have been changing (UNVERIFIED), which is a poor fit for a zero-account local setup.

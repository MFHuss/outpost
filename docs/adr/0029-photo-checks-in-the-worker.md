# ADR 0029: Photo checks in the worker: real type, no metadata, the checked bytes are the published bytes

- **Status:** Accepted (implemented 2026-12-11; Fahad accepted it the same day)
- **Date:** 2026-12-11
- **Supersedes part of:** [ADR 0018](0018-photo-uploads-and-moderation.md) (allowed types, the copy to `public/`, the blocking rule)
- **Refined by:** [ADR 0063](0063-photo-checks-in-another-region.md) (2026-12-22): where photos are checked, what is sent for a file over 5 MB or with transparency, and which files are redrawn before they are checked and published.
- **Related:** finding WRK-8 in the [security review](../security/review-2026-12.md#4-worker-outbox-media-account-deletion-asvs-v8-v11-v12-api3api4api6), ticket T14

## Context

ADR 0018 trusts the client in three places. The type check reads the declared MIME and never the file. EXIF and GPS are stripped only because the web client happens to re-encode, and other clients exist. The worker moderates `uploads/<id>` and then copies it to `public/`, but the presigned PUT is still valid at that point, so a second upload between the check and the copy would be published unchecked. Separately, Rekognition doesn't read WebP (inferred), so a WebP upload failed moderation, stayed `pending` forever, and an unknown label name passed.

## Decision

- **JPEG and PNG only.** WebP is no longer accepted by `POST /v1/media`. The web client already uploads JPEG.
- **The worker reads the upload once** and works only on those bytes:
  1. The magic bytes must match the declared type, otherwise the photo is rejected.
  2. Metadata is stripped in plain code, with no image library. For JPEG, segments are kept from an allow-list: APP0, APP2 only when it is an ICC profile, APP14, and the segments the decoder needs. Every other APPn (EXIF, XMP, IPTC, vendor GPS blocks, multi-picture data) and COM is dropped, and the file is cut at the first EOI, which removes a phone's second image or motion-photo video. For PNG it removes `tEXt`, `zTXt`, `iTXt`, `eXIf` and `tIME` and stops at `IEND`. A file that doesn't parse is rejected.
  3. Rekognition checks the cleaned bytes. It is sent the bytes directly up to 5 MB, or the pinned S3 object version above that; a larger file without a version id is rejected. The 5 MB limit is UNVERIFIED.
  4. The same bytes are written to `public/<id>.<ext>` with a PUT. There is no copy, so nothing uploaded later can reach the public copy.
- **Moderation fails closed.** A label at 80% confidence or more blocks the photo unless its category is on a short allowed list: suggestive, swimwear, alcohol, tobacco, gambling, rude gestures. A category name the code doesn't know blocks. The names are UNVERIFIED against the Rekognition taxonomy.
- **Nothing stays `pending`.** Housekeeping rejects a photo that is still `pending` after a day.

## Consequences

- The image data is not re-encoded. A crafted file that is a valid JPEG or PNG still reaches browsers as such; the media domain sends `X-Content-Type-Options: nosniff` and a restrictive CSP (INF-10).
- The worker holds up to 8 MB per photo in memory while it checks it.
- The worker role needs `s3:GetObject` and `s3:PutObject` instead of the copy. It already writes `public/`. Check the policy when the infra next changes.
- Mobile clients must upload JPEG or PNG.
- The allowed categories are a first guess and will be tuned from reports.

## Alternatives considered

- **Re-encode with `sharp` in the worker.** This also normalises the pixels and drops anything hidden in them, but it adds a native dependency to the worker image and a decoder attack surface. It is worth doing when server-side resizing arrives (ADR 0018, alternatives).
- **Copy with `CopySourceIfMatch` on the ETag seen at check time.** This closes the race too, but metadata would still need stripping, which needs the bytes anyway.
- **Keep WebP and convert it.** That needs a decoder (see `sharp`), and no client sends WebP today.

# ADR 0018: Photo uploads: presigned PUT to a quarantine prefix, moderated before anyone sees them

- **Status:** Accepted (Fahad accepted the proposals on 2026-12-11)
- **Date:** 2026-09-30
- **Refines:** [ADR 0003](0003-backend-stack.md) and [ADR 0012](0012-workers-on-fargate.md)
- **Superseded in part by:** [ADR 0029](0029-photo-checks-in-the-worker.md) (allowed types, the copy to `public/`, the blocking rule)

## Context

M4 adds avatars (1.5, 9.1), event covers (5.1) and community covers (6.3). Photos come from strangers and are shown to strangers, so an unchecked image must never be served. Image bytes should not pass through the API container, and heavy work must not run on the web server process.

## Decision

- **The browser re-encodes first.** The web client draws the photo to a canvas at most 1600 px on the long edge and uploads a JPEG. That keeps uploads small and strips EXIF data, including GPS location. The API still enforces type (JPEG, PNG, WebP) and an 8 MB limit, since other clients exist.
- **Upload goes straight to S3.** `POST /v1/media` creates a `media` row (`awaiting_upload`) and returns a presigned PUT URL for `uploads/<id>`. The client calls `POST /v1/media/:id/complete`, the API checks the object's size, marks the row `pending` and writes a `platform.media_moderate` outbox message.
- **The worker moderates.** It runs Rekognition `DetectModerationLabels` on the object. Approved images are copied to `public/<id>.<ext>` and the upload deleted; rejected ones are deleted and the labels kept on the row for review. Locally, `MEDIA_MODERATION=none` approves everything, and the API refuses that setting outside `APP_ENV=local`.
- **Only `public/` is ever served.** CloudFront's origin path is `/public`, so nothing under `uploads/` has a public URL. The API returns a photo URL only when the row is `approved`. An S3 lifecycle rule expires abandoned uploads.
- **Ownership is checked on attach.** A profile, event or community can only use a photo its own uploader created, for the purpose it was created for.

## Consequences

- A new photo shows a "checking" state for a few seconds. The web client polls the media status.
- Rekognition is billed per image (UNVERIFIED pricing) and its availability in ca-west-1 is UNVERIFIED. If it is not offered there, the worker calls it in another Canadian or US region, which moves image bytes across regions; that needs a privacy review before launch.
- The blocking categories and the 80% confidence threshold are a first guess (category names UNVERIFIED against the Rekognition docs). Rejected images are kept as labels only, not bytes, so tuning needs reports from real use.
- Recap photos (4.14) can reuse the same pipeline.

## Alternatives considered

- **Upload through the API.** Simpler auth, but large request bodies on the web process and double transfer.
- **Moderate synchronously in `complete`.** Faster feedback, but puts a slow third-party call on the request path and breaks the "heavy work on workers" rule.
- **Serve from the upload key with a flag.** One copy fewer, but a mistake in one check would expose unmoderated images. A separate prefix makes that structurally impossible.
- **Server-side resizing (Lambda or sharp in the worker).** Better for clients that can't resize, and likely needed for mobile later. Deferred: the browser handles it for now.

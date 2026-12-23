# s3-media

Private S3 bucket for user media (event images, avatars):

- public access fully blocked, bucket-owner-enforced ownership, SSE-S3 encryption, TLS-only policy;
- versioning with noncurrent versions expiring after 30 days, and stale multipart uploads cleaned up;
- CORS for browser uploads through presigned `PUT` URLs from the API (`cors_allowed_origins`, `Content-Type` header only);
- optional CloudFront distribution (`enable_cloudfront`, default true) reading the bucket through Origin Access Control, using the default `*.cloudfront.net` certificate until a media domain exists.

## Object layout

| Prefix | Written by | Read by | Served |
|---|---|---|---|
| `uploads/<id>` | the browser, with a presigned URL from the API | API (size check), worker (moderation; it sends the image to Rekognition, [ADR 0063](../../../docs/adr/0063-photo-checks-in-another-region.md)) | never |
| `public/<id>.<ext>` | the worker, copying an approved upload | CloudFront | yes |
| `recaps/<id>.<ext>` | the worker, writing an approved event recap photo (ADR 0050) | the API, through presigned GET links valid 15 minutes | never |

`recaps/` is outside the origin path and outside the bucket policy's `public/*` grant, so CloudFront can't serve it (asserted in `tests/media.tftest.hcl`). The `recaps_objects_arn` output scopes the IAM grants. No lifecycle rule for old versions under `recaps/` yet: it waits on the retention decision (open-questions.md, OQ-5).

CloudFront's origin path is `/public`, so `https://<cdn domain>/<id>.<ext>` maps to `public/<id>.<ext>`. The bucket policy also limits CloudFront to `public/*`, so an upload that has not passed moderation cannot be fetched through it even by guessing its key. The `public_base_url` output is the value the app reads as `MEDIA_PUBLIC_BASE_URL`.

Uploads are short-lived: a lifecycle rule deletes any left after `upload_expiration_days` (default 7) and drops deleted upload versions after one day, so rejected images are not kept for the 30-day version window.

Do not put private documents here.

The image-resizing Lambda from the architecture overview is not built yet.

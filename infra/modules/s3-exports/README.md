# s3-exports

Private S3 bucket for copies of people's data (personal data export, [ADR 0051](../../../docs/adr/0051-data-export.md)):

- public access fully blocked, bucket-owner-enforced ownership, SSE-S3 (AES256) encryption, TLS-only policy;
- no versioning, so a deleted copy is really gone;
- no CloudFront and no CORS: the API hands out a 60 second presigned `GET` link and the browser navigates to it;
- a lifecycle rule that deletes everything in the bucket (which holds only `exports/`) after `ceil(retention_hours / 24) + 1` days, and abandoned multipart uploads after one day.

## Retention is a required input

`retention_hours` has no default. It is how long the app keeps a copy (`DATA_EXPORT_RETENTION_HOURS`), the owner decides it (`docs/open-questions.md`, OQ-5), and the environment module creates this bucket only once it is set. The lifecycle rule is a safety net one day behind the app's own deletion (housekeeping, the person deleting the copy, account deletion), not the retention promise itself. S3 runs lifecycle rules on a daily cycle (UNVERIFIED against the S3 docs), so an object can outlive the rule date.

## Object layout

| Key | Written by | Read by |
|---|---|---|
| `exports/<export id>/data.json` | the worker | API, through a presigned link |
| `exports/<export id>/data.html` | the worker | API, through a presigned link |

Use the `objects_arn` output for IAM: the API gets `s3:GetObject` on it, the worker `s3:PutObject` and `s3:DeleteObject`, and nobody gets `s3:ListBucket`.

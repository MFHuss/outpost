# Data export: switching it on and off

*As of 2026-12-16. Decision record: [ADR 0051](../adr/0051-data-export.md). Nothing here has been applied: no AWS account exists yet.*

Data export is off everywhere. It needs two settings in the API and the worker, and it stays off if either is missing:

| Setting | Meaning |
|---|---|
| `EXPORTS_BUCKET` | The private bucket that holds copies. |
| `DATA_EXPORT_RETENTION_HOURS` | How long a copy is kept before the app deletes it (1 to 720). The owner decides it (`docs/open-questions.md`, OQ-5). It has no default. |

In AWS both come from one Terraform input, `data_export_retention_hours` (null means off). The bucket's lifecycle rule expires everything in the bucket after `ceil(hours / 24) + 1` days. It is a safety net behind the app's own deletion, not the retention promise.

Lowering the retention can end copies that are still valid. Each copy keeps the expiry it got when it was ready, but the lifecycle rule follows the new value at once, so S3 can remove the files of a copy whose expiry is still days away. Lower it only when no copy is ready, or accept that those copies end early.

## Switching on

1. The owner sets the retention (OQ-5). The Your data screen exists (as of 2026-12-16, PR 113): on the web at `/you/settings/your-data`, where the "your copy is ready" email, the inbox and the push all point, and in the mobile app as its own screen. The Terraform guard that refused a retention until then (`data_export_screen_shipped`) was removed with it. Switch on only once that web build is deployed in the environment. A mobile build from before PR 113 has no Your data screen: its inbox row opens nothing and its Settings have no entry, so people on it use the web page.
2. Set `data_export_retention_hours` in the environment's tfvars and apply. This creates the bucket and sets both settings together.
3. Check by hand, and record the result here: a full request, build and download in a browser; the download link works for 60 seconds and no longer; the `Content-Disposition` header on the stored object. Also check that the signed link itself asks for an attachment (its address holds `response-content-disposition`, which the API sets so a file never opens inside the browser), and that both downloads save a file instead of opening a page: in a desktop browser, and in the mobile app's in-app browser on iOS and on Android. Presigned `GET` and that header on SeaweedFS and S3 are UNVERIFIED.

## Switching off safely

The order matters. Removing the bucket setting while copies exist leaves files in the bucket that nothing will delete. The app guards against the worst of it: with no bucket set, deleting files throws, so housekeeping keeps the row and logs a warning, and a purge message retries and then lands in the dead-letter queue. That is a warning, not a clean state.

1. **Stop new exports first.** Set `data_export_paused = true` and apply. The retention setting goes away and the bucket setting stays. The API now answers 503 `export_retention_unset` to new requests and downloads, and builds that were queued are marked failed. The app can still delete files.
2. **Delete the files.** Wait about an hour for builds in flight to finish or fail. Then make every ready copy due, so housekeeping deletes its files and marks it `expired` on its next run:
   `UPDATE data_exports SET expires_at = now() WHERE status = 'ready';` (run by hand by an engineer, once, in the environment's database).
   Check that no row is `ready` and that the bucket has no objects under `exports/`. Delete leftovers by hand if there are any.
3. **Wait 7 days.** Account deletion queues a purge for copies that ended within the last 7 days, and housekeeping deletes their files again for 7 days (`EXPORT_PURGE_RETRY_MS`). Removing the bucket setting sooner turns those purges into dead letters.
4. **Remove the bucket setting.** Set `data_export_retention_hours` to null (and `data_export_paused` back to false) and apply. Terraform refuses to destroy a bucket that still holds objects, because `force_destroy` is false outside throwaway environments.

## Files that may be left behind

- A purge that fails every retry ends in the dead-letter queue. While the person's rows still exist (copy `deleted` or `failed`), housekeeping deletes their files again on every run for seven days after the copy ended.
- After an account is deleted, its `data_exports` rows are gone, so nothing points to the files any more. If that purge ends in the dead-letter queue, the dead-letter alarm is the signal and the bucket's lifecycle rule removes the files within `ceil(hours / 24) + 1` days. Outpost does not keep personal data to close this gap.
- Housekeeping logs `exportDeleteErrors` and `exportsExpired` in its run line. A rising `exportDeleteErrors` means files are not being deleted.

## Logs

When data export is switched off on purpose (no retention setting, with or without a bucket), its routes answer 503 `export_retention_unset`, which is logged at warn so it does not count toward the error alarm (ADR 0043). Every other 503 is still an error, including `feature_unavailable` (a bucket missing while a retention is set, or the field cipher with no key) and `payments_off`: either means a deploy lost a setting. The list of codes is `FEATURE_OFF_CODES` in `apps/api/src/common/feature-off.filter.ts`.

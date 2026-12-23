# ADR 0063: Photos are checked in a region that offers the check, and nothing starts until that region is chosen

- **Status:** Proposed (awaiting Fahad: the region, and whether photos may leave Canada for the check)
- **Date:** 2026-12-22
- **Refines:** [ADR 0018](0018-photo-uploads-and-moderation.md) and [ADR 0029](0029-photo-checks-in-the-worker.md)

## Context

Every upload is checked by Amazon Rekognition (`DetectModerationLabels`) before anyone sees it. The worker called it in the app's own region, `ca-west-1`. Checked against AWS's pages on 2026-12-22:

- `ca-west-1` has no Rekognition endpoint, and `ca-central-1` offers the face operations only ([endpoints and quotas](https://docs.aws.amazon.com/general/latest/gr/rekognition.html)). So **no Canadian region can check a photo**, and moving the app to `ca-central-1` does not help. The US regions (`us-east-1`, `us-east-2`, `us-west-1`, `us-west-2`) are listed without that restriction.
- Rekognition reads an S3 object only when the bucket is in its own region ([S3Object](https://docs.aws.amazon.com/rekognition/latest/APIReference/API_S3Object.html)). Image bytes sent with the call may be up to 5 MB ([limits](https://docs.aws.amazon.com/rekognition/latest/dg/limits.html)). Uploads may be up to 8 MB.
- AWS may keep images sent to Rekognition and use them to improve its services, possibly in yet another region, unless the organization sets an AI services opt-out policy ([Rekognition FAQ](https://aws.amazon.com/rekognition/faqs/), [opt-out policies](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out.html)).

As it was, every photo on a deployed environment would have stayed "checking" until housekeeping rejected it a day later.

## Decision

1. **`MEDIA_MODERATION_REGION` names the region that checks photos.** Terraform passes it from `media_moderation_region`.
2. **It has no default.** Any working value sends photos out of Canada, and that is the owner's decision ([open questions](../open-questions.md)). Until it is made, `terraform plan` stops for the missing variable, and an API or worker started without the setting (any `APP_ENV` but `local`) refuses to start with a message that names it.
3. **`ca-west-1` and `ca-central-1` are refused** by Terraform and by the app, because the call would fail for every photo. If AWS adds the operation there, remove the region from both lists.
4. **Across regions, the worker sends the image itself.** Up to 5 MB, the exact bytes that will be published. Above that, a JPEG copy made with `sharp`, at most 2,048 pixels on its longest side, used for the check and then dropped. In the same region a large file is still read from S3 by its pinned version (ADR 0029).
5. **What cannot be copied is rejected, never published unchecked:** a file `sharp` cannot read, a strip under 80 pixels on its short side (Rekognition's minimum), and an interlaced PNG or progressive JPEG above about 16.8 megapixels, which would be decoded whole in memory (320 to 550 MB at the 67 megapixel limit, measured 2026-12-22; the worker has 512 MB). Copies are made one at a time for the same reason.

### Why refuse to start, rather than run with photos off

Both keep photos in Canada. Refusing to start is the safer one here:

- The gap is found by whoever deploys, before the deploy, with the reason in the message. With photos off, people using the app would find it.
- "Off" needs a new state in the API and in every photo screen on web and mobile. Until all of them had it, someone would pick a photo and see it fail, or see "checking" for good, which is the fault being fixed.
- Nothing is deployed yet, so no running environment stops.

The cost: a first deploy waits for this decision even if nobody would upload a photo there.

## Consequences

- Once a region is set, photos leave Canada for the check. The bucket, the published copies and the database stay in `ca-west-1`. Before real people use the app, the privacy notice has to say so, and so does the list of companies in the personal data export. Neither says it today, because it is not true yet.
- The AI services opt-out policy should be on in the AWS Organization before the first photo is sent. It is a setting in the management account, not in this Terraform.
- Checking a smaller copy can miss detail that only shows at full size. Up to 5 MB the original is checked.
- The API image gains `sharp` (already in the repository through Next.js) and its prebuilt libvips.
- Not run against AWS: no account exists. The cross-region call with real credentials is UNVERIFIED.

## Alternatives

- **Default to a US region.** Simplest, but it would take a privacy decision without saying so.
- **Photos off until the region is set.** See above.
- **Reject files over 5 MB** in place of shrinking them. No new dependency, but the app accepts up to 8 MB, and a phone photo over 5 MB is ordinary.
- **A copy bucket in the other region.** A second place where photos are stored, with its own deletion rules.
- **Another moderation service, or a model in our own container.** Could keep photos in Canada. A new vendor, or a model to run and tune; worth a look if the answer to a US region is no.

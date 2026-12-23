# ADR 0063: Photos are checked in a US region, named by a setting with no default

- **Status:** Accepted (decided by Fahad on 2026-12-22: photos may be checked in a US region)
- **Date:** 2026-12-22
- **Refines:** [ADR 0018](0018-photo-uploads-and-moderation.md) and [ADR 0029](0029-photo-checks-in-the-worker.md)

## Context

Every upload is checked by Amazon Rekognition (`DetectModerationLabels`) before anyone sees it. The worker called it in the app's own region, `ca-west-1`. Checked against AWS's pages on 2026-12-22:

- `ca-west-1` has no Rekognition endpoint, and `ca-central-1` offers the face operations only ([endpoints and quotas](https://docs.aws.amazon.com/general/latest/gr/rekognition.html)). So **no Canadian region can check a photo**, and moving the app to `ca-central-1` does not help.
- `us-west-2` (Oregon) offers it: the same page lists the endpoint with no restriction, and a default quota of 50 `DetectModerationLabels` calls a second.
- Rekognition reads an S3 object only when the bucket is in its own region ([S3Object](https://docs.aws.amazon.com/rekognition/latest/APIReference/API_S3Object.html)). Image bytes sent with the call may be up to 5 MB ([limits](https://docs.aws.amazon.com/rekognition/latest/dg/limits.html)). Uploads may be up to 8 MB.

As it was, every photo on a deployed environment would have stayed "checking" until housekeeping rejected it a day later.

### What AWS says it keeps

Read 2026-12-22. This is what the pages say, not a legal opinion.

- Rekognition "may store and use image and video inputs processed by the service solely to provide and maintain the service and, unless you opt out [...], to improve and develop the quality of Amazon Rekognition and other Amazon machine-learning/artificial-intelligence technologies" ([FAQ, Data Privacy](https://aws.amazon.com/rekognition/faqs/)).
- For service improvement, AWS "might store such content in an AWS Region outside of the AWS Region where you are using the service" ([opt-out policies](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out.html)).
- An AI services opt-out policy in AWS Organizations stops that use and deletes the copies kept for it. Content needed to provide the service is not covered by that deletion (same page).
- Stored inputs can be deleted on request to AWS (FAQ).
- The pages read give **no time limit** for what is kept to provide the service.

## Decision

1. **Photos are checked in `us-west-2`**, the nearest US region to Calgary, in dev, staging and prod. Each environment root names it (`media_moderation_region`).
2. **The app's setting, `MEDIA_MODERATION_REGION`, has no default.** It decides that photos leave Canada, so it is always written down. An API or worker started without it (any `APP_ENV` but `local`) refuses to start, with a message that names it.
3. **Only the four US regions that offer the call are accepted**, by Terraform and by the app. That is what was agreed and what people are told; another country is a new decision.
4. **The worker sends the image itself.** Up to 5 MB, the exact bytes that will be published. Above that, a JPEG copy made with `sharp`, at most 2,048 pixels on its longest side, used for the check and then dropped. This replaces ADR 0029's reading of large files from S3.

   **What is checked has to look like what people see**, so a file that decoders may colour differently is never published as it came:
   - A **plain** file is published byte for byte, without its metadata: a grey, RGB or palette PNG, or an ordinary 8-bit grey or YCbCr JPEG.
   - PNG's other colour chunks (`gAMA`, `cHRM`, `sRGB`, `cICP`, `sBIT`, `bKGD` and the HDR ones) are dropped, and so are a JPEG's gain maps. Browsers apply some of these and the check did not: a near-white PNG with a gamma of 0.003 was checked as nearly blank and shown as a full picture. A PNG with one of them now shows as sRGB.
   - Anything with a **colour profile, CMYK or Adobe colour data, or transparency** is decoded once by the worker and written again as a plain sRGB file of the same type, at most 2,560 pixels on its longest side. That file is the one checked and published, so it does not matter how anyone else would have read the original. One still over the 8 MB upload limit is rejected: a crafted 1.9 MB PNG came out at 229 MB before these limits.
5. **A PNG with transparent parts is checked twice, at any size:** as a copy laid on white and as one laid on black. Either failing hides the photo. What people see depends on what is behind the picture, and a picture drawn only in the transparency is one plain colour on some background. When the two copies come out the same, nothing shows through (a screenshot with an opaque alpha channel), and only one is sent.
6. **What cannot be checked is rejected for good, never published unchecked and not retried.** Read from the file's header, before anything is decoded:
   - a side over 10,000 pixels or under 80, Rekognition's limits for this call ([limits](https://docs.aws.amazon.com/rekognition/latest/dg/limits.html)), and more than 67 megapixels (ADR 0050's limit);
   - when it has to be decoded, a copy that would come out under 80 pixels on its short side, or a file that is decoded whole in memory and is too big for that: an interlaced PNG above about 8.4 megapixels or a progressive JPEG above about 16.8.

   A file `sharp` cannot read is rejected too.
7. **Photos are decoded one at a time, on one thread.** The worker has 512 MB and also runs the payment jobs. For the whole Node process, measured on Windows on 2026-12-22 and 23 (figures vary with the picture):

   | File | Peak memory |
   | --- | --- |
   | 16-bit PNG with a colour profile and transparency, 10,000 x 2,300 (7.7 MB, the highest seen) | 282 MB |
   | The same, interlaced, 10,000 x 838 | 264 MB |
   | 16-bit PNG with transparency, 10,000 x 6,700, refused once redrawn | 251 MB |
   | JPEG with a colour profile, 10,000 x 6,700 | 135 MB |
   | Progressive JPEG with a colour profile, 4,096 x 4,096 | 187 MB |
   | Refused from the header: PNG, 65,536 x 1,024 | 501 MB before this check |
   | Refused from the header: PNG, 800,000 x 83 (a 6.6 MB file) | 1,647 MB before this check |

   About 66 MB of each figure is Node before the photo; the worker itself uses more than that. With one thread per core, an early version took 461 MB where one thread took 210. Not measured in the worker's own container.

### Why refuse to start, rather than run with photos off

- Whoever deploys finds a missing setting, with the reason in the message. With photos off, people using the app would find it.
- "Off" needs a new state in the API and in every photo screen on web and mobile. Until all of them had it, someone would pick a photo and see it fail, or see "checking" for good, which is the fault being fixed.

## Consequences

- **Every uploaded photo is sent to the United States**: avatars, event and community covers, and recap photos, including those that are then rejected. The bucket, the published copies and the database stay in `ca-west-1`. The [vendor register](../compliance/vendor-register.md), the [data inventory](../compliance/policies/data-classification-and-retention.md#data-inventory) and the list of companies in a person's data export say so.
- **Still to do before the first real photo:** set the AI services opt-out policy in the AWS Organization (management account, not in this Terraform), and have the privacy notice say it. The notice's wording is for the owner and a lawyer.
- Checking a smaller copy can miss detail that only shows at full size. Up to 5 MB the original is checked, unless it is a PNG with transparency.
- A photo with a colour profile, such as an iPhone's Display P3, is published in sRGB: its colours stay right, but the most vivid ones are toned down. A JPEG redrawn this way is compressed a second time (quality 92).
- A photo's rotation is stored in its metadata, which is dropped. The web and mobile apps turn photos upright before they upload; a file sent straight to the API is published as its pixels lie.
- A PNG with real transparency costs two checks.
- A panorama over 10,000 pixels wide is refused as too large. The web and mobile apps shrink photos to 1,600 pixels first, so only a direct API client meets this.
- The API image gains `sharp` (already in the repository through Next.js) and its prebuilt libvips.
- Not run against AWS: no account exists. The cross-region call with real credentials is UNVERIFIED.

## Alternatives

- **A default region in the app.** Simplest, but photos would leave Canada without anyone having written it down.
- **Photos off until the region is set.** See above.
- **Redraw every upload.** One rule for all files, but every ordinary JPEG would lose some quality for nothing.
- **Convert only the copy that is checked, and publish the original.** The check would then rely on our reading of a colour profile matching every browser's and phone's.
- **Reject files over 5 MB** in place of shrinking them. No new dependency, but the app accepts up to 8 MB, and a phone photo over 5 MB is ordinary.
- **A copy bucket in the other region.** A second place where photos are stored, with its own deletion rules.
- **Another moderation service, or a model in our own container.** Could keep photos in Canada, at the cost of a new vendor, or a model to run and tune.

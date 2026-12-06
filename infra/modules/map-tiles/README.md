# map-tiles

Hosting for the Explore map (ADR [0023](../../../docs/adr/0023-self-hosted-map-tiles.md)):

- a private S3 bucket (public access blocked, SSE-S3, TLS-only policy, versioning with 30-day noncurrent expiry);
- a CloudFront distribution reading it through Origin Access Control, on the default `*.cloudfront.net` certificate, HTTPS only;
- a response headers policy with CORS for `GET`/`HEAD`, allowing the `Range` header and exposing `Content-Range`, `Content-Length`, `Accept-Ranges` and `ETag`, which MapLibre's PMTiles protocol needs to read one file with range requests (UNVERIFIED against the CloudFront docs).

Terraform creates the empty host only. `scripts/maps/publish-calgary-tiles.sh` fills it (see [docs/operations/map-tiles.md](../../../docs/operations/map-tiles.md)).

| Variable | Default | Meaning |
|---|---|---|
| `name` | required | Prefix, for example `outpost-dev`. The bucket is `<name>-tiles-<account id>`. |
| `cors_allowed_origins` | `["*"]` | Origins allowed to fetch tiles. |
| `style_key` | `style.json` | Object key of the style. |
| `cloudfront_price_class` | `PriceClass_100` | North America and Europe. |
| `force_destroy` | `false` | Allow destroying a non-empty bucket. |

Outputs: `bucket_name`, `bucket_arn`, `distribution_id`, `base_url`, `style_url` (the value for `NEXT_PUBLIC_MAP_STYLE_URL`).

Test: `cd infra/modules/map-tiles && terraform init && terraform test`.

# Map tiles runbook

How the Explore map gets its tiles (ADR [0023](../adr/0023-self-hosted-map-tiles.md)). Last reviewed 2026-12-06. Every vendor detail below is **UNVERIFIED** against current Protomaps, MapLibre, CloudFront and AWS docs; check them the first time.

## One-time setup per environment

1. Set `enable_map_tiles = true` in the environment's tfvars (the `TFVARS` variable on the GitHub environment for deploys) and apply `infra/envs/<env>`. This creates the bucket, the CloudFront distribution and the SSM parameter `/outpost/<env>/config/NEXT_PUBLIC_MAP_STYLE_URL`. The bucket is empty, so the style URL returns 403 or 404 until you publish.
2. Publish the tiles (below).
3. Deploy the web app. The deploy workflow reads the `map_style_url` output and builds the web app with it as `NEXT_PUBLIC_MAP_STYLE_URL`. For a local run, put the same URL in `apps/web/.env.local`.

## Publishing or refreshing

Needs the AWS CLI, Terraform, `jq`, `curl`, `git`, Node 22 and the [go-pmtiles](https://github.com/protomaps/go-pmtiles/releases) CLI (`pmtiles`), and AWS credentials that can read the Terraform state and write the tiles bucket.

```powershell
bash scripts/maps/publish-calgary-tiles.sh dev
```

What the script does:

1. **Extract Calgary.** `pmtiles extract https://build.protomaps.com/<YYYYMMDD>.pmtiles calgary.pmtiles --bbox=-114.35,50.83,-113.85,51.25 --maxzoom=15` reads only the needed byte ranges from the Protomaps daily planet build. Override the box with `BBOX` and the deepest zoom with `MAXZOOM`. Pass a build date as the second argument to pin one.
2. **Build the style.** `@protomaps/basemaps` generates the layers for the `light` flavor. The script wraps them in a style whose source is `pmtiles://<cdn>/calgary.pmtiles` and whose `glyphs` and `sprite` point at the same CDN.
3. **Fonts and sprites** are copied from the `protomaps/basemaps-assets` repository, so the map makes no third-party requests.
4. **Upload** to the bucket, then invalidate `/style.json` and `/calgary.pmtiles`.

Bucket versioning keeps overwritten objects for 30 days. To roll back a bad extract, restore the previous version of `calgary.pmtiles` in the S3 console and invalidate the path again.

## Checking it works

```powershell
curl -I https://<cdn domain>/style.json
curl -s -H "Range: bytes=0-16383" -o NUL -w "%{http_code} %{size_download}\n" https://<cdn domain>/calgary.pmtiles
```

The second call should print `206 16384`. A `200` with the full size means range requests are not reaching S3 and the map will download the whole file. In the browser, open Explore: tiles load as many small `206` responses.

## Design notes

- The style and the extract are separate files, so restyling does not need a new extract.
- The style's cache lifetime is 5 minutes (set at upload). The extract and assets use the distribution's default (one day, UNVERIFIED), which is why the script invalidates.
- Attribution to OpenStreetMap and Protomaps is part of the style's source and must stay visible on the map.
- Tiles are public data. The CORS policy allows any origin by default; set `map_tiles_cors_origins` to the web origins to restrict it.

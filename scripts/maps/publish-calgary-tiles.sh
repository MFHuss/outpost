#!/usr/bin/env bash
# Builds the Calgary map tiles and uploads them to an environment's tiles
# bucket: a PMTiles extract of the Protomaps planet build, the MapLibre style
# that points at it, and the fonts and sprites the style needs.
# See docs/operations/map-tiles.md.
#
# Usage:
#   scripts/maps/publish-calgary-tiles.sh ENVIRONMENT [BUILD_DATE]
#
#   ENVIRONMENT  dev, staging or prod
#   BUILD_DATE   Protomaps daily build to cut from, YYYYMMDD (default: the
#                newest the script can find, trying today and the 6 days before)
#
# Needs: the AWS CLI v2 (credentials that can read the Terraform outputs and
# write the tiles bucket), terraform, jq, curl, git, node 22 with npm, and the
# go-pmtiles CLI (`pmtiles`, https://github.com/protomaps/go-pmtiles/releases).
#
# Everything about the Protomaps build URL, the `pmtiles extract` flags, the
# @protomaps/basemaps API and the basemaps-assets layout is UNVERIFIED against
# their current docs. Check them if a step fails.
set -euo pipefail

[[ $# -ge 1 ]] || { sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
environment=$1
build_date=${2:-}
case "$environment" in dev | staging | prod) ;; *) echo "Unknown environment: $environment" >&2; exit 2 ;; esac

# Calgary and a margin (west, south, east, north), and the deepest zoom kept.
BBOX=${BBOX:--114.35,50.83,-113.85,51.25}
MAXZOOM=${MAXZOOM:-15}
BASEMAPS_VERSION=${BASEMAPS_VERSION:-5}   # @protomaps/basemaps major, UNVERIFIED
FLAVOR=${FLAVOR:-light}

repo_root=$(cd "$(dirname "$0")/../.." && pwd)
tf_dir="$repo_root/infra/envs/$environment"
for tool in aws terraform jq curl git node npm pmtiles; do
  command -v "$tool" > /dev/null || { echo "Missing tool: $tool" >&2; exit 1; }
done

output() { terraform -chdir="$tf_dir" output -json "$1" | jq -er '. // empty'; }
bucket=$(output map_tiles_bucket_name) || { echo "map_tiles_bucket_name is empty: set enable_map_tiles = true and apply infra/envs/$environment first." >&2; exit 1; }
style_url=$(output map_style_url)
distribution=$(output map_tiles_distribution_id)
base_url=${style_url%/style.json}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# 1. Extract Calgary from the Protomaps daily planet build (byte-range reads,
#    so only the needed tiles are downloaded).
if [[ -z $build_date ]]; then
  for days_ago in 0 1 2 3 4 5 6; do
    candidate=$(date -u -d "-$days_ago day" +%Y%m%d 2> /dev/null || date -u -v-"${days_ago}"d +%Y%m%d)
    if curl --silent --head --fail "https://build.protomaps.com/$candidate.pmtiles" > /dev/null; then
      build_date=$candidate
      break
    fi
  done
fi
[[ -n $build_date ]] || { echo "No Protomaps build found; pass BUILD_DATE." >&2; exit 1; }
echo "Extracting $BBOX from the $build_date build (maxzoom $MAXZOOM)"
pmtiles extract "https://build.protomaps.com/$build_date.pmtiles" "$work/calgary.pmtiles" \
  --bbox="$BBOX" --maxzoom="$MAXZOOM"

# 2. Style JSON from @protomaps/basemaps, pointing at the CDN.
mkdir "$work/style" && (
  cd "$work/style"
  npm init -y > /dev/null
  npm install --no-audit --no-fund --loglevel=error "@protomaps/basemaps@$BASEMAPS_VERSION"
  BASE_URL=$base_url FLAVOR=$FLAVOR node --input-type=module -e '
    import { layers, namedFlavor } from "@protomaps/basemaps";
    import { writeFileSync } from "node:fs";
    const base = process.env.BASE_URL;
    const flavor = process.env.FLAVOR;
    const style = {
      version: 8,
      name: "Outpost",
      glyphs: `${base}/fonts/{fontstack}/{range}.pbf`,
      sprite: `${base}/sprites/v4/${flavor}`,
      sources: {
        protomaps: {
          type: "vector",
          url: `pmtiles://${base}/calgary.pmtiles`,
          attribution: "<a href=\"https://github.com/protomaps/basemaps\">Protomaps</a> © <a href=\"https://openstreetmap.org\">OpenStreetMap</a>",
        },
      },
      layers: layers("protomaps", namedFlavor(flavor), { lang: "en" }),
    };
    writeFileSync("style.json", JSON.stringify(style));
  '
)

# 3. Fonts and sprites (self-hosted, so the map makes no third-party requests).
git clone --depth 1 --quiet https://github.com/protomaps/basemaps-assets "$work/assets"

# 4. Upload. The .pmtiles file goes first so the style never points at a
#    missing file. No cache-control on the extract: it is replaced in place,
#    and CloudFront revalidates with the ETag.
aws s3 cp "$work/calgary.pmtiles" "s3://$bucket/calgary.pmtiles" --content-type application/octet-stream
aws s3 sync "$work/assets/fonts" "s3://$bucket/fonts" --delete --only-show-errors
aws s3 sync "$work/assets/sprites" "s3://$bucket/sprites" --delete --only-show-errors
aws s3 cp "$work/style/style.json" "s3://$bucket/style.json" \
  --content-type application/json --cache-control "public, max-age=300"

# 5. Let the new files through the CDN straight away.
aws cloudfront create-invalidation --distribution-id "$distribution" \
  --paths "/style.json" "/calgary.pmtiles" > /dev/null

echo "Published to s3://$bucket. Style: $style_url"
echo "Set NEXT_PUBLIC_MAP_STYLE_URL to that URL (the deploy workflow does this when map tiles are on)."

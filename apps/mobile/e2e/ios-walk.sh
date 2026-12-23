#!/bin/bash
# Boots iPhone simulators, installs the built app and walks through it with Maestro.
# Needs macOS with Xcode, APP (the built Outpost.app), OUT (a folder for the results),
# the API on :3001 (apps/web/e2e/stack.mjs) and Metro on :8081: see .github/workflows/ios.yml.
# A failed walk doesn't stop the ones after it; the script fails at the end.
set -uo pipefail
cd "$(dirname "$0")"
here=$PWD
mkdir -p "$OUT/screens" "$OUT/accessibility"
failed=()

boot() { # name, device type
  udid=$(xcrun simctl create "$1" "$2") || exit 1
  xcrun simctl boot "$udid"
  xcrun simctl bootstatus "$udid" > /dev/null
  xcrun simctl location "$udid" set 51.0447,-114.0719
  xcrun simctl spawn "$udid" log stream --predicate 'process == "Outpost"' > "$OUT/app-$3.log" 2>&1 &
  logger=$!
  xcrun simctl install "$udid" "$APP" || exit 1
}

walk() { # flow
  echo "::group::$1"
  (cd "$OUT/screens" && maestro --udid "$udid" test --debug-output "$OUT/maestro/$1" \
    --env "PAST_SLUG=${past_slug:-}" "$here/flows/$1.yaml") || {
    failed+=("$1")
    xcrun simctl io "$udid" screenshot "$OUT/screens/$1-FAILED.png"
  }
  # What VoiceOver is given for the screen the walk ended on.
  maestro --udid "$udid" hierarchy > "$OUT/accessibility/$1.json" 2> /dev/null
  echo '::endgroup::'
}

xcrun simctl list runtimes devicetypes | grep -iE 'ios|iphone' > "$OUT/simulators.txt"
node seed.mjs base || exit 1

boot 'Outpost iPhone 17' 'iPhone 17' 17
node seed.mjs png "$OUT/sample.png" && xcrun simctl addmedia "$udid" "$OUT/sample.png"
walk 1-sign-up
node seed.mjs maya
past_slug=$(node seed.mjs past-slug)
walk 2-explore-join
walk 3-create
walk 5-photos
walk 4-account
xcrun simctl ui "$udid" appearance dark
walk 7-dark
kill "$logger"
xcrun simctl shutdown "$udid"

boot 'Outpost iPhone SE' 'iPhone SE (3rd generation)' se
xcrun simctl ui "$udid" content_size accessibility-extra-large
walk 6-small-large-text
kill "$logger"

if [ ${#failed[@]} -gt 0 ]; then
  echo "::error::Walks that failed: ${failed[*]}"
  exit 1
fi

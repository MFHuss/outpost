#!/bin/bash
# Walks through the app on two iPhone simulators with Maestro: a current iPhone, then the
# smallest one in dark mode with large text. A failed flow doesn't stop the ones after it; the
# script fails at the end. Needs macOS with Xcode, and:
#   APP   the built Outpost.app        OUT   a folder for the results
#   the API on :3001 with its control server on :3002 (apps/web/e2e/stack.mjs)
#   Metro on :8081                     See .github/workflows/ios.yml.
# `ios-walk.sh boot` only starts the first simulator, to have it ready.
set -uo pipefail
cd "$(dirname "$0")/flows" || exit 1
# A simulator that has just started can take minutes to be ready for Maestro.
export MAESTRO_DRIVER_STARTUP_TIMEOUT=400000
export API_URL=http://localhost:3001 CONTROL_URL=http://127.0.0.1:3002
failed=()

boot() { # device type
  udid=$(xcrun simctl list devices | grep "Outpost $1 (" | grep -oE '[0-9A-F]{8}-[0-9A-F-]{27}' | head -1)
  [ -n "$udid" ] || udid=$(xcrun simctl create "Outpost $1" "$1") || exit 1
  xcrun simctl bootstatus "$udid" -b > /dev/null || exit 1
}

install() { # log name
  xcrun simctl location "$udid" set 51.0447,-114.0719
  xcrun simctl spawn "$udid" log stream --predicate \
    'process == "Outpost" AND (messageType == error OR messageType == fault OR subsystem BEGINSWITH "com.facebook.react")' \
    > "$OUT/app-$1.log" 2>&1 &
  # iOS shows this keyboard tip once, in place of the keys.
  xcrun simctl spawn "$udid" defaults write com.apple.keyboard.preferences \
    DidShowContinuousPathIntroduction -bool true
  xcrun simctl install "$udid" "$APP" || exit 1
}

sample() { node ../../scripts/sample-data.mjs "$@"; }
slug() { node -p "require('../../.expo/sample-data.json').events.$1.slug"; }

walk() { # flows; Maestro starts once for all of them
  echo "::group::$*"
  maestro --udid "$udid" test --debug-output "$OUT/maestro" \
    --env "PAST_SLUG=${past:-}" --env "HOSTED_SLUG=${hosted:-}" "${@/%/.yaml}" || failed+=("$*")
  echo '::endgroup::'
}

boot 'iPhone 17'
[ "${1:-}" = boot ] && exit
mkdir -p "$OUT/screens"
sample base || exit 1
install iphone-17
sample png "$OUT/sample.png" && xcrun simctl addmedia "$udid" "$OUT/sample.png"
walk 1-sign-up
sample maya && past=$(slug past)
sample requests && hosted=$(slug hosted)
walk 2-explore-join 3-create 4-photos 5-requests-reports 6-account
xcrun simctl shutdown "$udid"

boot 'iPhone SE (3rd generation)'
xcrun simctl ui "$udid" appearance dark
xcrun simctl ui "$udid" content_size accessibility-extra-large
install iphone-se
walk 7-small-dark-large-text 8-delete-type
# The API stops answering until the picture of the waiting screen has been taken.
api=$(pgrep -f e2e/stack.mjs)
kill -STOP $api
(
  for _ in $(seq 1 150); do
    [ -n "$(find "$OUT/maestro" -name '905-*.png')" ] && break
    sleep 1
  done
  kill -CONT $api
) &
walk 9-delete-confirm
wait $!
xcrun simctl shutdown "$udid"

find "$OUT/maestro" -name '[0-9][0-9][0-9]-*.png' -exec cp {} "$OUT/screens/" \;
if [ ${#failed[@]} -gt 0 ]; then
  echo "::error::Failed in: ${failed[*]}"
  exit 1
fi

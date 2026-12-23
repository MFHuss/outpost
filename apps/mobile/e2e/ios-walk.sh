#!/bin/bash
# Boots an iPhone simulator, installs the built app and opens it.
# Needs macOS with Xcode, APP (the built Outpost.app), OUT (a folder for the results),
# the API on :3001 and Metro on :8081: see .github/workflows/ios.yml.
set -euo pipefail
cd "$(dirname "$0")"
BUNDLE_ID=app.outpost.mobile

udid=$(xcrun simctl create 'Outpost iPhone 17' 'iPhone 17')
xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid"
xcrun simctl spawn "$udid" log stream --predicate 'process == "Outpost"' > "$OUT/app.log" 2>&1 &
xcrun simctl install "$udid" "$APP"
xcrun simctl launch "$udid" "$BUNDLE_ID"
sleep 45
xcrun simctl io "$udid" screenshot "$OUT/launch.png"
maestro --udid "$udid" hierarchy > "$OUT/hierarchy.json" || true
xcrun simctl list runtimes devicetypes | grep -iE 'ios|iphone' > "$OUT/simulators.txt"

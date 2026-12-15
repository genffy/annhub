#!/usr/bin/env bash
# Run from website/ after either a test build or the release build.
set -euo pipefail
pnpm run start > "$RUNNER_TEMP/website-preview.log" 2>&1 &
preview_pid=$!
trap 'kill "$preview_pid" 2>/dev/null || true' EXIT
for attempt in $(seq 1 30); do
  echo "Waiting for the static preview ($attempt/30)"
  if curl --fail --silent "$WEBSITE_SMOKE_ORIGIN/__deployment.json" > /dev/null; then
    node ../scripts/smoke-website.mjs --local
    exit 0
  fi
  sleep 1
done
cat "$RUNNER_TEMP/website-preview.log"
exit 1

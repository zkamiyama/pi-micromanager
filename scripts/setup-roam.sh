#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
case "$#:${1:-}" in
  0:) ;;
  2:--pi) [[ -n "$2" && "$2" != -* ]] || exit 2 ;;
  *) echo "Usage: npm run roam:setup [-- --pi NAME]" >&2; exit 2 ;;
esac
command -v pi-roam >/dev/null || { echo "Install Pi Roam and put pi-roam on PATH. See roam/README.md." >&2; exit 1; }
node -e 'const [major,minor,patch]=process.versions.node.split(".").map(Number)
if(major<26 || major===26 && (minor<15 || minor===15 && patch<1)) {
  console.error("Use Node.js 26.15.1 or later for the Pi Roam CLI.")
  process.exit(1)
}'
pi-roam status "$@" >/dev/null || { echo "Start the selected Pi Roam server first." >&2; exit 1; }
OPENUI_TELEMETRY_DISABLED=1 npm ci --include=dev --no-fund --no-audit
if [[ ! -s BUILD_COMMIT || ! -s dist/host/control-plane.js ]]; then
  ./node_modules/.bin/tsc -p tsconfig.json
fi
node --input-type=module -e 'await import("./studio/execution-host.mjs")'
echo "Only continue if every owner of this Pi may control the entire workspace."
pi-roam plugin install "$PWD/roam" "$@"
echo 'Open Micromanager in Pi Roam after starting the host with npm run roam.'

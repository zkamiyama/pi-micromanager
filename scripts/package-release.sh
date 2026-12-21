#!/usr/bin/env bash
# Run in a fresh checkout after npm run build and npm run demo:html.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
test "$(git rev-parse HEAD)" = "${GITHUB_SHA:-$(git rev-parse HEAD)}"
git diff --exit-code HEAD --quiet
version=$(node --print 'require("./package.json").version')
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9.-]+)?$ ]]
name="pi-micromanager-$version"
mkdir -p "${1:?Provide an output directory}"
output=$(realpath "$1")
test ! -e "$output/$name.zip"
test ! -e "$output/SHA256SUMS"

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
git archive --prefix="$name/" HEAD -- . ':(exclude).github' ':(exclude)node_modules' | tar -xf - -C "$stage"
test -s dist/studio/index.html
test -s dist/micromanager-demo.html
test -s dist/host/control-plane.js
test -s dist/renderer/home.js
test -s dist/renderer/home.css
test -s dist/renderer/diagram.js
test ! -e dist/pi-web
test -z "$(find "$stage" dist -type l -print -quit)"
cp -R dist "$stage/$name/"
git rev-parse HEAD > "$stage/$name/BUILD_COMMIT"
(cd "$stage" && zip -q -r "$name.zip" "$name" && unzip -tq "$name.zip")
mv "$stage/$name.zip" "$output/"
(cd "$output" && sha256sum "$name.zip" > SHA256SUMS && sha256sum -c SHA256SUMS)

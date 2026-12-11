#!/usr/bin/env bash
# Build a Chrome Web Store / Edge Add-ons ready zip.
# Whitelist-based: .git, _metadata (Chrome's reserved dir), node_modules,
# .DS_Store and store assets are never included.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(python3 -c "import json;print(json.load(open('manifest.json'))['version'])")
OUT="dist/gemini-side-panel-${VERSION}.zip"

FILES=(
  manifest.json
  background.js
  gemini-bridge.js
  gemini-main-world.js
  page-agent.js
  page-extractor.js
  region-selector.js
  rules.json
  sidepanel.html
  sidepanel.js
  sidepanel.css
  icons
  vendor
  LICENSE
)

for f in "${FILES[@]}"; do
  [ -e "$f" ] || { echo "missing required file: $f" >&2; exit 1; }
done

mkdir -p dist
rm -f "$OUT"
zip -X -r "$OUT" "${FILES[@]}" -x '*.DS_Store' -x '*__MACOSX*' >/dev/null

# sanity checks
if unzip -l "$OUT" | grep -qE '_metadata|\.git/'; then
  echo "FAIL: forbidden entry in zip" >&2
  exit 1
fi

echo "built $OUT ($(du -h "$OUT" | cut -f1))"
unzip -l "$OUT"

#!/usr/bin/env bash
# Netlify hosts the web app and a complete set of matching release assets.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./clients/desktop/mygo.json').version")
version="${PILOTHOUSE_VERSION:-$version-$(date -u +%Y%m%d%H%M)}"
(cd web && npm ci --no-audit --no-fund && npm run build)
bash scripts/build-server.sh web/dist/releases "$version"
if [[ "${URL:-}" == "https://server.dev-tool.cool" ]]; then
  node scripts/retain-clients.mjs
fi

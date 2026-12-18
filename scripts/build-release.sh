#!/usr/bin/env bash
# The official backup site uses the same COS redirects as EdgeOne.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./clients/desktop/mygo.json').version")
version="${PILOTHOUSE_VERSION:-$version-$(date -u +%Y%m%d%H%M)}"
(cd web && npm ci --no-audit --no-fund && npm run build)
if [[ "${URL:-}" == "https://server.dev-tool.cool" || "${SITE_NAME:-}" == "server-management-cli" ]]; then
  node scripts/stage-downloads.mjs --netlify
else
  bash scripts/build-server.sh web/dist/releases "$version"
fi

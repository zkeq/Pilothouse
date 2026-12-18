#!/usr/bin/env bash
# Builds the web UI, embeds it into the Go server and cross-compiles release
# binaries into web/dist/releases so the Netlify site can serve install.sh and
# the binaries. Publish only complete releases.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${PILOTHOUSE_VERSION:-0.1.0-$(date -u +%Y%m%d%H%M)}"

cd "$ROOT/web"
(npm ci --no-audit --no-fund || npm install --no-audit --no-fund) && npm run build || exit 1

if ! command -v go >/dev/null 2>&1; then
  echo "go not found"
  exit 1
fi

EMBED="$ROOT/server/internal/app/webui"
find "$EMBED" -mindepth 1 -delete
cp -R "$ROOT/web/dist/." "$EMBED/"
rm -rf "$EMBED/releases"

mkdir -p "$ROOT/web/dist/releases"
cd "$ROOT/server"
for arch in amd64 arm64; do
  echo "building linux/$arch"
  if CGO_ENABLED=0 GOOS=linux GOARCH=$arch go build -trimpath -ldflags "-s -w -X main.version=$VERSION" -o "$ROOT/web/dist/releases/pilothouse-linux-$arch" ./cmd/pilothouse; then
    echo "ok linux/$arch"
  else
    echo "go build failed for linux/$arch" >&2
    exit 1
  fi
done
(cd "$ROOT/web/dist/releases" && sha256sum pilothouse-linux-amd64 pilothouse-linux-arm64 > SHA256SUMS)
echo "$VERSION" > "$ROOT/web/dist/releases/VERSION"
if [[ "${URL:-}" == "https://server-management-cli.netlify.app" ]]; then
  node "$ROOT/scripts/retain-clients.mjs"
fi
# keep the repo's placeholder page for source builds
git -C "$ROOT" checkout -- server/internal/app/webui 2>/dev/null || true
exit 0

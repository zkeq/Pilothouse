#!/usr/bin/env bash
# Builds the web UI, embeds it into the Go server and cross-compiles release
# binaries into web/dist/releases so the Netlify site can serve install.sh and
# the binaries. Go failures do not fail the web deploy.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${PILOTHOUSE_VERSION:-0.1.0-$(date -u +%Y%m%d%H%M)}"

cd "$ROOT/web"
(npm ci --no-audit --no-fund || npm install --no-audit --no-fund) && npm run build || exit 1

if ! command -v go >/dev/null 2>&1; then
  echo "go not found, skipping server binaries"
  exit 0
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
    echo "WARNING: go build failed for linux/$arch" >&2
  fi
done
echo "$VERSION" > "$ROOT/web/dist/releases/VERSION"
# keep the repo's placeholder page for source builds
git -C "$ROOT" checkout -- server/internal/app/webui 2>/dev/null || true
exit 0

#!/usr/bin/env bash
# Shared by Netlify and the two tag pipelines. Keep the source placeholder intact.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
out=${1:?output directory}
version=${2:?server version}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+-[0-9]{12}$ ]]
test -s web/dist/index.html
mkdir -p "$out"
out=$(cd "$out" && pwd)
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
cp -R server/{cmd,internal,go.mod,go.sum} "$stage/"
cp -R web/dist/{index.html,assets,favicon.svg,install.sh,install-agent.sh,upgrade.sh} "$stage/internal/app/webui/"
cd "$stage"
export CGO_ENABLED=0 GOOS=linux GOMIPS=softfloat GOMIPS64=softfloat
files=()
for arch in 386 amd64 arm armv6 armv7 arm64 loong64 mips mipsle mips64 mips64le ppc64 ppc64le riscv64 s390x; do
  export GOARCH=$arch GOARM=5
  case "$arch" in armv[67]) export GOARCH=arm GOARM="${arch#armv}" ;; esac
  file="pilothouse-linux-$arch"
  echo "Building $file"
  go build -buildvcs=false -trimpath -ldflags "-s -w -X main.version=$version" -o "$out/$file" ./cmd/pilothouse
  files+=("$file")
done
cd "$out"
# Git Bash marks binary files with '*'. Keep filenames identical for the
# installer and upgrade script, both of which look up the second field.
sha256sum "${files[@]}" | sed 's/ \*pilothouse-/  pilothouse-/' > SHA256SUMS
echo "$version" > VERSION

#!/usr/bin/env bash
# Cache only published artifacts, never source credentials or freshly built web assets.
set -euo pipefail
base=https://server.dev-tool.cool
case "${1:-}" in
  manifests)
    mkdir -p download-index/{clients,releases}
    for file in clients/SHA256SUMS releases/SHA256SUMS releases/VERSION; do
      curl -fsS --proto '=https' --connect-timeout 10 --max-time 25 --retry 3 \
        "$base/$file" -o "download-index/$file"
    done
    grep -Exq '[0-9]+\.[0-9]+\.[0-9]+-[0-9]{12}' download-index/releases/VERSION
    ;;
  fetch)
    # Schedule each digest once, even when stable aliases refer to versioned files.
    declare -A seen=() names=()
    mkdir -p files
    : > downloads.txt
    for dir in clients releases; do
      while IFS= read -r line || [[ -n $line ]]; do
        [[ $line =~ ^([0-9a-f]{64})[[:space:]]{2}([a-z0-9.-]+)$ ]]
        hash=${BASH_REMATCH[1]}
        name=${BASH_REMATCH[2]}
        case "$dir" in
          clients) [[ $name =~ ^(pilothouse-[0-9a-z.-]+\.(apk|zip|dmg|exe|tar\.gz)|update-(android|darwin-universal|windows-amd64)\.json|index\.html)$ ]] ;;
          releases) [[ $name =~ ^pilothouse-linux-[a-z0-9]+$ ]] ;;
        esac
        [[ ! -v names[$dir/$name] ]]
        names[$dir/$name]=$hash
        if [[ ! -v seen[$hash] ]]; then
          seen[$hash]=1
          printf '%s/%s/%s\n  out=%s\n  checksum=sha-256=%s\n' "$base" "$dir" "${name%index.html}" "$hash" "$hash" >> downloads.txt
        fi
      done < "download-index/$dir/SHA256SUMS"
    done
    echo "Fetching ${#seen[@]} distinct files for ${#names[@]} downloads"
    aria2c -i downloads.txt -d "$PWD/files" -j8 -x4 -s4 -k1M \
      --check-integrity=true --continue=true --file-allocation=none \
      --max-tries=5 --retry-wait=3 --connect-timeout=12 --timeout=45 \
      --summary-interval=15 --show-console-readout=false --download-result=hide
    for path in "${!names[@]}"; do
      ln "files/${names[$path]}" "download-index/$path"
    done
    bash "$0" verify download-index
    ;;
  verify)
    cd "${2:?site directory}"
    for file in index.html update-{android,darwin-universal,windows-amd64}.json pilothouse-{android.apk,windows-x64.exe,macos-universal.dmg}; do
      test -s "clients/$file"
    done
    for arch in 386 amd64 arm armv6 armv7 arm64 loong64 mips mipsle mips64 mips64le ppc64 ppc64le riscv64 s390x; do
      test -s "releases/pilothouse-linux-$arch"
    done
    for dir in clients releases; do
      (cd "$dir" && sha256sum --strict -c SHA256SUMS)
    done
    ;;
  *) exit 2 ;;
esac

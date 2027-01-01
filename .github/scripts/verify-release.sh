#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -ne 3 ]; then
  echo "usage: verify-release.sh <directory> <tag> <commit>" >&2
  exit 2
fi

directory=$1
tag=$2
commit=$3
export LC_ALL=C
archive="playdqmj1-music-${tag#v}.tar.zst"

fail() {
  echo "ERROR: $1" >&2
  exit 1
}

check_package() {
  local package listed found
  package=$(mktemp -d)
  trap 'rm -rf "$package"' RETURN
  tar --extract --zstd --file "$directory/$archive" --directory "$package"
  (cd "$package" && sha256sum --check --quiet --strict SHA256SUMS) || fail "$archive holds a file that differs from its SHA256SUMS"
  listed=$(cut -c 67- "$package/SHA256SUMS" | sort)
  found=$(find "$package" -mindepth 1 ! -type d ! -path "$package/SHA256SUMS" -printf '%P\n' | sort)
  diff <(echo "$listed") <(echo "$found") >&2 || fail "$archive holds a file that its SHA256SUMS does not name"
  jq -e --arg version "${tag#v}" --arg commit "$commit" '.version == $version and .commit == $commit' \
    "$package/version.json" > /dev/null || fail "version.json does not describe ${tag#v} at $commit"
}

"$(dirname "$(realpath "$0")")/verify-files.sh" "$@" "playdqmj1-music-${tag#v}.cdx.json" "$archive"
check_package
sums=$(cd "$directory" && sha256sum -- *)
tee "$directory/SHA256SUMS" <<< "$sums"

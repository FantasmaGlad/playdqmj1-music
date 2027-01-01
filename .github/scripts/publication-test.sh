#!/usr/bin/env bash
set -euo pipefail

scripts=$(dirname "$(realpath "$0")")
# shellcheck source=.github/scripts/release-bench.sh
source "$scripts/release-bench.sh" playdqmj1-music
archive="$work/dist/playdqmj1-music-1.0.0.tar.zst"
materials="$work/dist/playdqmj1-music-1.0.0.cdx.json"

package() {
  local tree
  tree=$(mktemp -d -p "$work")
  mkdir "$tree/site"
  echo "{\"version\": \"1.0.0\", \"commit\": \"$commit\"}" > "$tree/version.json"
  echo page > "$tree/site/index.html"
  (cd "$tree" && sha256sum site/index.html version.json > SHA256SUMS && "$@")
  tar --create --zstd --file "$archive" -C "$tree" .
  attest "$archive"
}

create_files() {
  rm -rf "$work/dist"
  mkdir "$work/dist"
  echo materials > "$materials"
  attest "$materials"
  package true
}

check_verification() {
  local run=("$scripts/verify-release.sh" "$work/dist" v1.0.0 "$commit")
  create_files
  check "the expected attested files" accepted "${run[@]}"
  check "SHA256SUMS covers the four files" "accepted 4" grep -c . "$work/dist/SHA256SUMS"
  check "SHA256SUMS already present" "not the expected ones" "${run[@]}"
  create_files
  rm "$materials"
  check "an absent file" "not the expected ones" "${run[@]}"
  create_files
  echo altered >> "$archive"
  check "a file altered after its attestation" "is not attested by $identity" "${run[@]}"
  package sh -c 'echo altered >> site/index.html'
  check "a file altered inside the package" "differs from its SHA256SUMS" "${run[@]}"
  package sh -c 'echo extra > site/extra.html'
  check "a file that the package does not name" "does not name" "${run[@]}"
  package rm site/index.html
  check "a file missing from the package" "differs from its SHA256SUMS" "${run[@]}"
  package sh -c 'sed -i s/1.0.0/1.0.1/ version.json && sha256sum site/index.html version.json > SHA256SUMS'
  check "a package of another version" "does not describe 1.0.0 at $commit" "${run[@]}"
  package sh -c 'sed -i s/0123456789/9876543210/ version.json && sha256sum site/index.html version.json > SHA256SUMS'
  check "a package of another commit" "does not describe 1.0.0 at $commit" "${run[@]}"
}

check_verification
[ "$failures" -eq 0 ]

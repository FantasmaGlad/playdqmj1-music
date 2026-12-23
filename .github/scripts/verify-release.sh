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
identity="https://github.com/$GITHUB_REPOSITORY/.github/workflows/release.yml@refs/tags/$tag"
archive="playdqmj1-studio-${tag#v}.tar.zst"
subjects=("playdqmj1-studio-${tag#v}.cdx.json" "$archive")

fail() {
  echo "ERROR: $1" >&2
  exit 1
}

check_list() {
  local expected found
  expected=$(printf '%s\n' "${subjects[@]}" "${subjects[@]/%/.sigstore.json}" | sort)
  found=$(find "$directory" -mindepth 1 -printf '%P\n' | sort)
  diff <(echo "$expected") <(echo "$found") >&2 || fail "the files to publish are not the expected ones"
  [ -z "$(find "$directory" -mindepth 1 \( ! -type f -o -empty \))" ] || fail "an entry is empty or not a regular file"
}

check_attestation() {
  gh attestation verify "$directory/$1" --bundle "$directory/$1.sigstore.json" --repo "$GITHUB_REPOSITORY" \
    --cert-identity "$identity" --source-ref "refs/tags/$tag" --source-digest "$commit" \
    --deny-self-hosted-runners > /dev/null || fail "$1 is not attested by $identity"
  echo "$1: attested by $identity"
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

check_list
for subject in "${subjects[@]}"; do
  check_attestation "$subject"
done
check_package
sums=$(cd "$directory" && sha256sum -- *)
tee "$directory/SHA256SUMS" <<< "$sums"

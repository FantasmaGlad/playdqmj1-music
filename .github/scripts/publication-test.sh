#!/usr/bin/env bash
set -euo pipefail

scripts=$(dirname "$(realpath "$0")")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WORK="$work" GITHUB_REPOSITORY=owner/playdqmj1-studio PATH="$work/bin:$PATH"
identity=https://github.com/owner/playdqmj1-studio/.github/workflows/release.yml@refs/tags/v1.0.0
commit=0123456789abcdef0123456789abcdef01234567
archive="$work/dist/playdqmj1-studio-1.0.0.tar.zst"
materials="$work/dist/playdqmj1-studio-1.0.0.cdx.json"
failures=0

check() {
  local name=$1 expected=$2 outcome
  shift 2
  if outcome=$("$@" 2>&1); then
    outcome="accepted $outcome"
  fi
  if [[ "$outcome" == *"$expected"* ]]; then
    echo "OK $name"
  else
    echo "ERROR $name: $outcome, expected $expected"
    failures=$((failures + 1))
  fi
}

create_gh() {
  mkdir "$work/bin"
  cat > "$work/bin/gh" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
echo "$*" >> "$WORK/calls"
case "$1 $2" in
  "attestation verify")
    [ "$6" = --repo ] && [ "$8" = --cert-identity ] && [ "${10}" = --source-ref ] && [ "${12}" = --source-digest ]
    [ "$(cat "$5")" = "$7 $9 ${11} ${13} $(sha256sum "$3" | cut -d ' ' -f 1)" ]
    ;;
  "release create") ;;
  "api --paginate") cat "$WORK/releases" ;;
  "api --method")
    case "$3 $4" in
      DELETE*) ;;
      POST*) echo "## Generated list" ;;
      GET*) cat "$WORK/runs" ;;
    esac
    ;;
esac
STUB
  chmod +x "$work/bin/gh"
}

attest() {
  echo "owner/playdqmj1-studio ${2:-$identity} refs/tags/v1.0.0 $commit $(sha256sum "$1" | cut -d ' ' -f 1)" > "$1.sigstore.json"
}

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
  rm "$archive.sigstore.json"
  check "an absent attestation" "not the expected ones" "${run[@]}"
  create_files
  touch "$work/dist/extra"
  check "an extra file" "not the expected ones" "${run[@]}"
  create_files
  : > "$archive"
  check "an empty file" "empty or not a regular file" "${run[@]}"
  create_files
  mv "$archive" "$work/moved"
  ln -s "$work/moved" "$archive"
  check "a link" "empty or not a regular file" "${run[@]}"
  create_files
  echo altered >> "$archive"
  check "a file altered after its attestation" "is not attested by $identity" "${run[@]}"
  create_files
  attest "$archive" "${identity/release.yml/ci.yml}"
  check "an attestation of another workflow" "is not attested by $identity" "${run[@]}"
  attest "$archive" "${identity/v1.0.0/v0.9.0}"
  check "an attestation of another tag" "is not attested by $identity" "${run[@]}"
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

check_notes() {
  local notes="$scripts/../release/notes.md" fingerprint
  fingerprint=$(gpg --batch --quiet --show-keys --with-colons "$scripts/../release/playdqmj1-release-key.asc" | awk -F: '$1 == "fpr" {print $10; exit}')
  check "the notes give the fingerprint of the release key" accepted grep -qxF "\`$fingerprint\`" <(tr -d ' ' < "$notes")
  check "the notes accept a signature of this key only" accepted grep -qF 'gpgv --keyring ./release.gpg SHA256SUMS.asc SHA256SUMS &&' "$notes"
}

check_draft() {
  local run verified
  create_files
  "$scripts/verify-release.sh" "$work/dist" v1.0.0 "$commit" > /dev/null
  verified=$(sha256sum < "$work/dist/SHA256SUMS" | cut -d ' ' -f 1)
  run=("$scripts/draft-release.sh" "$work/dist" v1.0.0 "$scripts/../release/notes.md" "$verified")
  : > "$work/calls"
  : > "$work/releases"
  check "a first draft" "draft created" "${run[@]}"
  check "the release is only a draft" accepted grep -E '^release create v1\.0\.0 .*--draft --verify-tag ' "$work/calls"
  check "nothing publishes the release" accepted test -z "$(grep -E 'release edit|--draft=false|PATCH' "$work/calls" || true)"
  echo "41 true" > "$work/releases"
  check "a former draft is replaced" "removed the former draft 41" "${run[@]}"
  echo "42 false" > "$work/releases"
  : > "$work/calls"
  check "a published release" "already published" "${run[@]}"
  check "a published release is left alone" accepted test -z "$(grep -E 'DELETE|release create' "$work/calls" || true)"
  echo extra > "$work/dist/extra"
  check "a file added after verification" "the files to publish are not the verified ones" "${run[@]}"
  rm "$work/dist/extra"
  echo altered >> "$archive"
  check "a file altered after verification" "the files changed after verification" "${run[@]}"
  verified=$(cd "$work/dist" && find . -type f ! -name SHA256SUMS -printf '%P\n' | sort | xargs sha256sum --)
  echo "$verified" > "$work/dist/SHA256SUMS"
  check "a file altered with its checksum" "is not the one that the verification wrote" "${run[@]}"
}

runs() {
  jq -n --arg commit "$commit" --argjson app "$2" --arg status "$3" --arg conclusion "$4" --argjson count "$1" \
    '{check_runs: [range($count) | {head_sha: $commit, app: {id: $app}, status: $status, conclusion: $conclusion, html_url: "url"}]}' \
    > "$work/runs"
}

check_ci() {
  local run=("$scripts/require-ci.sh" "$commit")
  runs 2 15368 completed success
  check "a commit whose checks succeeded" "accepted \"ci result\" succeeded" "${run[@]}"
  runs 0 15368 completed success
  check "a commit without check" "did not succeed" "${run[@]}"
  runs 1 15368 completed failure
  check "a failed check" "did not succeed" "${run[@]}"
  runs 1 15368 in_progress ""
  check "a check that is not finished" "did not succeed" "${run[@]}"
  runs 1 99 completed success
  check "a check written by another application" "did not succeed" "${run[@]}"
}

create_gh
check_verification
check_notes
check_draft
check_ci
[ "$failures" -eq 0 ]

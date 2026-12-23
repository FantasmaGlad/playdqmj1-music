#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
  echo "usage: build-twice.sh <output directory> [<package already built>]" >&2
  exit 2
fi

out=$(realpath -m "$1")
first=${2:+$(realpath "$2")}
repository=$(git -C "$(dirname "$(realpath "$0")")" rev-parse --show-toplevel)
mkdir -p "${RUNNER_TEMP:-/tmp}"
work=$(mktemp -d -p "${RUNNER_TEMP:-/tmp}" package.XXXXXX)
trap 'rm -rf "$work"' EXIT

build() {
  git clone --quiet "$repository" "$1"
  pnpm --dir "$1" install --frozen-lockfile
  env -u CARGO_TARGET_DIR pnpm --dir "$1" run package
}

if [ -z "$first" ]; then
  build "$work/first"
  first="$work/first/dist/release"
fi
second="$work/another/directory/second"
build "$second"

diff --recursive "$first" "$second/dist/release"
mkdir -p "$out"
cp "$first"/playdqmj1-studio-* "$out/"
(cd "$out" && sha256sum -- playdqmj1-studio-*)

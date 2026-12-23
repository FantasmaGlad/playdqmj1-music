#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "usage: scripts/check-local-paths.sh <directory>[:<directory>...] <file>..." >&2
  exit 2
fi

text=$(mktemp)
trap 'rm -f "$text"' EXIT

directories=$(tr ':' '\n' <<< "$1" | grep .)
shift
for file in "$@"; do
  strings -a "$file" > "$text"
  if grep -F -e "$directories" "$text" >&2 || grep -E '/(home|root|Users)/|C:[\\]' "$text" >&2; then
    echo "$file contains a path of the build host" >&2
    exit 1
  fi
done

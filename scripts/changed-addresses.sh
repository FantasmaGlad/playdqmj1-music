#!/usr/bin/env bash
set -euo pipefail
built=$1
site=${2:-https://music.dqmj1.wiki}
work=$(mktemp -d)
trap 'rm -rf "${work:?}"' EXIT

without_digests() {
  sed --regexp-extended 's#(/assets/[a-z-]+)-[A-Z0-9]{8}\.#\1.#g' "$1"
}

grep --only-matching '<loc>[^<]*' "$built/sitemap.xml" | sed 's/^<loc>//' > "$work/addresses"
[ -s "$work/addresses" ] || { echo "$built/sitemap.xml names no address" >&2 && exit 1; }
while read -r address; do
  path=/${address#*://*/}
  answer=$(curl --silent --show-error --retry 3 --max-time 30 --output "$work/served" --write-out '%{http_code}' "$site$path")
  case $answer in
    200) cmp --silent <(without_digests "$work/served") <(without_digests "$built${path}index.html") || echo "$address" ;;
    404) echo "$address" ;;
    *) echo "$site$path answers $answer" >&2 && exit 1 ;;
  esac
done < "$work/addresses"

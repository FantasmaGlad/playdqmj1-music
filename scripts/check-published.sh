#!/usr/bin/env bash
set -euo pipefail
site=${1:-https://music.dqmj1.wiki}
readonly POLICY="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "${work:?}"' EXIT

fetch() {
  curl --silent --show-error --proto "=${site%%:*}" --retry 3 --max-time 60 "$@"
}

node "$root/web/shared/build.ts" "$work"
mapfile -t files < <(cd "$work/music" && find . -type f ! -name CNAME ! -name .nojekyll ! -name 404.html -printf '%P\n' | sort)
[ "${#files[@]}" -gt 3 ]
for file in "${files[@]}"; do
  fetch --fail "$site/${file%index.html}" --output "$work/served"
  cmp "$work/served" "$work/music/$file"
done
echo "${#files[@]} published files are those of the repository"

fetch --fail --head "$site/" > "$work/headers"
for header in "strict-transport-security: max-age=" "x-content-type-options: nosniff" "content-security-policy: $POLICY" "referrer-policy: no-referrer"; do
  grep --quiet --ignore-case --fixed-strings "$header" "$work/headers" || { echo "$site/ has no header $header" >&2 && exit 1; }
done
echo "$site/ has its headers"

answer=$(fetch --output "$work/served" --write-out '%{http_code}' "$site/absent")
[ "$answer" = 404 ] || { echo "an absent address answers $answer" >&2 && exit 1; }
cmp "$work/served" "$work/music/404.html"
echo "an absent address answers 404"
target=$(curl --silent --show-error --location --retry 3 --max-time 30 --output /dev/null --write-out '%{url_effective}' "http://${site#*://}/")
[ "$target" = "$site/" ] || { echo "http leads to $target" >&2 && exit 1; }
echo "http leads to $site/"

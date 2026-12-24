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

media_type() {
  case $1 in
    *.html) echo text/html ;;
    *.css) echo text/css ;;
    *.js) echo '(text|application)/javascript' ;;
    *.wasm) echo application/wasm ;;
    *.png) echo image/png ;;
    *.json) echo application/json ;;
    .well-known/api-catalog) echo 'application/linkset\+json; profile="https://www\.rfc-editor\.org/info/rfc9727"' ;;
    *) echo '[a-z]+/[a-z0-9.+-]+' ;;
  esac
}

require_headers() {
  local address=$1 file=$2 header
  tr -d '\r' < "$work/headers" > "$work/lines"
  for header in "strict-transport-security: max-age=31536000; includeSubDomains" "x-content-type-options: nosniff" \
    "content-security-policy: $POLICY" "referrer-policy: no-referrer"; do
    grep --quiet --ignore-case --line-regexp --fixed-strings "$header" "$work/lines" \
      || { echo "$address has no header $header" >&2 && exit 1; }
  done
  if [[ "$file" == licenses/* ]]; then
    grep --quiet --ignore-case --line-regexp "x-robots-tag: noindex" "$work/lines" || { echo "$address may be indexed" >&2 && exit 1; }
  elif grep --quiet --ignore-case "^x-robots-tag:" "$work/lines"; then
    echo "$address is kept out of the search engines" >&2
    exit 1
  fi
  grep --quiet --ignore-case --extended-regexp "^content-type: $(media_type "$file")(;.*)?$" "$work/lines" \
    || { echo "$address has the wrong media type" >&2 && exit 1; }
}

node "$root/web/shared/build.ts" "$work"
mapfile -t files < <(cd "$work/music" && find . -type f ! -name CNAME ! -name .nojekyll ! -name 404.html -printf '%P\n' | sort)
[ "${#files[@]}" -gt 3 ]
for file in "${files[@]}"; do
  address="$site/${file%index.html}"
  fetch --fail "$address" --output "$work/served" --dump-header "$work/headers"
  cmp "$work/served" "$work/music/$file"
  require_headers "$address" "$file"
done
echo "${#files[@]} published files are those of the repository, with their headers"

answer=$(fetch --output "$work/served" --write-out '%{http_code}' "$site/absent")
[ "$answer" = 404 ] || { echo "an absent address answers $answer" >&2 && exit 1; }
cmp "$work/served" "$work/music/404.html"
echo "an absent address answers 404"
target=$(curl --silent --show-error --location --retry 3 --max-time 30 --output /dev/null --write-out '%{url_effective}' "http://${site#*://}/")
[ "$target" = "$site/" ] || { echo "http leads to $target" >&2 && exit 1; }
echo "http leads to $site/"

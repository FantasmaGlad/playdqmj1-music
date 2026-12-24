#!/usr/bin/env bash
set -euo pipefail
host=$1
public=$2
endpoint=${3:-https://api.indexnow.org/indexnow}
files=$(find "$public" -maxdepth 1 -type f -regextype posix-extended -regex '.*/[0-9a-f]{32}\.txt' -printf '%f\n')
key=${files%.txt}
if ! [[ "$key" =~ ^[0-9a-f]{32}$ ]] || [ "$(cat "$public/$key.txt")" != "$key" ]; then
  echo "$public must hold one IndexNow key file, named after its content" >&2
  exit 1
fi

body=$(jq --null-input --raw-input --arg host "$host" --arg key "$key" '{host: $host, key: $key, urlList: [inputs | select(. != "")]}')
if [ "$(jq '.urlList | length' <<<"$body")" -eq 0 ]; then
  echo "no address changed"
  exit 0
fi
jq --raw-output '.urlList[]' <<<"$body"
curl --fail --silent --show-error --retry 3 --max-time 30 --json "$body" --output /dev/null \
  --write-out 'IndexNow answered %{http_code}\n' "$endpoint"

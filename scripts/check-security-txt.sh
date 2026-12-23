#!/usr/bin/env bash
set -euo pipefail
minimum_days=${1:-1}
readonly FINGERPRINT=EE53031A96ACF37A4650666EE5E2E368F2A1F706
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
file=${2:-$root/web/music/public/.well-known/security.txt}
GNUPGHOME=$(mktemp -d)
export GNUPGHOME
trap 'gpgconf --kill all; rm -rf "${GNUPGHOME:?}"' EXIT

gpg --batch --quiet --import "$root/.github/security/playdqmj1-security-key.asc"
status=$(gpg --batch --status-fd 1 --output "$GNUPGHOME/signed" --verify "$file" 2> /dev/null) \
  || { echo "$file: the signature is not valid" >&2 && exit 1; }
grep --quiet "^\[GNUPG:\] VALIDSIG $FINGERPRINT " <<< "$status" \
  || { echo "$file: signed by another key" >&2 && exit 1; }
expires=$(sed -n 's/^Expires: //p' "$GNUPGHOME/signed")
[ -n "$expires" ] || { echo "$file: no expiry" >&2 && exit 1; }
left=$((($(date --date="$expires" +%s) - $(date +%s)) / 86400))
echo "security.txt: $left days left"
[ "$left" -ge "$minimum_days" ] || { echo "security.txt: less than $minimum_days days left" >&2 && exit 1; }

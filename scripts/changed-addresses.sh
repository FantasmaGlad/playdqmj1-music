#!/usr/bin/env bash
set -euo pipefail
built=$1
published=${2:-https://music.dqmj1.wiki/sitemap.xml}

addresses() {
  grep --only-matching --extended-regexp '<loc>[^<]+</loc>(<lastmod>[^<]+</lastmod>)?' | sort
}

before=$(curl --fail --silent --show-error --location --retry 3 --max-time 30 "$published")
comm -13 <(addresses <<<"$before") <(addresses < "$built") | sed -E 's#^<loc>([^<]+)</loc>.*#\1#'

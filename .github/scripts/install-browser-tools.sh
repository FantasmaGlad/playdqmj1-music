#!/usr/bin/env bash
set -euo pipefail

snapshot=20261220T000000Z
apt-get update -qq --snapshot "$snapshot"
apt-get install -y -qq --no-install-recommends --snapshot "$snapshot" pulseaudio zstd

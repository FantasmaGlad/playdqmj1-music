#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "usage: web/music/tests/browser/speakers.sh <command>..." >&2
  exit 2
fi

runtime=$(mktemp -d)
finish() {
  pulseaudio --kill 2> /dev/null || true
  rm -rf "$runtime"
}
trap finish EXIT

export XDG_RUNTIME_DIR="$runtime"
pulseaudio --daemonize --exit-idle-time=-1 -n \
  --load=module-native-protocol-unix --load=module-null-sink

"$@"

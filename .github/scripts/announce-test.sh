#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
work=$(mktemp -d)
trap 'kill "${server:-}" 2> /dev/null || true; rm -rf "${work:?}"' EXIT

page() {
  printf '<p>%s</p><script src="/assets/main-%s.js"></script>\n' "$2" "$3" > "$1/index.html"
}

serve() {
  python3 - "$work" <<'PYTHON' &
import http.server, pathlib, sys

work = pathlib.Path(sys.argv[1])


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *arguments):
        super().__init__(*arguments, directory=str(work / "served"))

    def log_message(self, *arguments):
        pass

    def do_GET(self):
        if (work / "broken").exists():
            self.send_error(503)
        else:
            super().do_GET()

    def do_POST(self):
        (work / "posted").write_bytes(self.rfile.read(int(self.headers["Content-Length"])))
        self.send_response(200)
        self.end_headers()


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
(work / "port").write_text(str(server.server_port))
server.serve_forever()
PYTHON
  server=$!
  for _ in {1..100}; do
    [ -s "$work/port" ] && return
    sleep 0.05
  done
  echo "the test server does not answer" >&2 && exit 1
}

expect() {
  local what=$1 wanted=$2 found=$3
  [ "$found" = "$wanted" ] || { printf '%s: found "%s", not "%s"\n' "$what" "$found" "$wanted" >&2 && exit 1; }
}

mkdir -p "$work"/{built,served}/{fr,ja}
printf '<url><loc>https://music.dqmj1.wiki%s</loc></url>\n' / /fr/ /ja/ > "$work/built/sitemap.xml"
for language in . fr ja; do
  page "$work/built/$language" same NEWNEWNE
  page "$work/served/$language" same OLDOLDOL
done
serve
site="http://127.0.0.1:$(cat "$work/port")"
changed() { "$root/scripts/changed-addresses.sh" "$work/built" "$site"; }
announce() { "$root/scripts/announce.sh" music.dqmj1.wiki "$root/web/music/public" "$site/indexnow"; }

expect "another digest alone" "" "$(changed)"
page "$work/built/fr" other NEWNEWNE
expect "a page that changes" "https://music.dqmj1.wiki/fr/" "$(changed)"
rm -r "$work/served/fr" "$work/served/ja"
expect "pages that are new" $'https://music.dqmj1.wiki/fr/\nhttps://music.dqmj1.wiki/ja/' "$(changed)"
touch "$work/broken"
if changed > /dev/null 2>&1; then echo "a site that fails is read as unchanged" >&2 && exit 1; fi
rm "$work/broken"

announce <<< $'https://music.dqmj1.wiki/\nhttps://music.dqmj1.wiki/fr/' > /dev/null
expect "the announced host" music.dqmj1.wiki "$(jq --raw-output .host "$work/posted")"
expect "the announced addresses" '["https://music.dqmj1.wiki/","https://music.dqmj1.wiki/fr/"]' "$(jq --compact-output .urlList "$work/posted")"
expect "the announced key" "$(jq --raw-output .key "$work/posted")" "$(cat "$root/web/music/public/$(jq --raw-output .key "$work/posted").txt")"
rm "$work/posted"
announce < /dev/null > /dev/null
[ ! -e "$work/posted" ] || { echo "nothing to announce is announced" >&2 && exit 1; }
grep --quiet --fixed-strings 'run: scripts/announce.sh music.dqmj1.wiki web/music/public <<<' "$root/.github/workflows/pages.yml" \
  || { echo "the publication does not announce music.dqmj1.wiki" >&2 && exit 1; }
echo "the changed addresses are found and announced"

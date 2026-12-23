#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$(realpath "${BASH_SOURCE[0]}")")/.." && pwd)
music="$root/web/music"
target=$(realpath -m "${CARGO_TARGET_DIR:-$root/target}")

tools=$(mktemp -d)
staged="$tools/modules"
trap 'rm -rf "$tools"' EXIT

fetch() {
  local url=$1 digest=$2 file=$3
  curl --fail --silent --show-error --location --proto '=https' --retry 3 "$url" -o "$file"
  printf '%s  %s\n' "$digest" "$file" | sha256sum --check --quiet -
}

bindgen="wasm-bindgen-0.2.130-x86_64-unknown-linux-musl"
fetch "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/0.2.130/$bindgen.tar.gz" \
  9687f3bb551b9f66f37ed32a40d7913a00f7962db653054e56857bc306c3227f "$tools/bindgen.tgz"
tar -xzf "$tools/bindgen.tgz" -C "$tools" "$bindgen/wasm-bindgen"
binaryen="binaryen-version_131"
fetch "https://github.com/WebAssembly/binaryen/releases/download/version_131/$binaryen-x86_64-linux.tar.gz" \
  b5bf1f0eaf17c63ee588ff7a5954dc8f6ce2c26989051c66f24dfe9ece3e46db "$tools/binaryen.tgz"
tar -xzf "$tools/binaryen.tgz" -C "$tools" "$binaryen/bin/wasm-opt"

cargo_home=${CARGO_HOME:-$HOME/.cargo}
sysroot=$(cd "$root" && rustc --print sysroot)

build_modules() {
  local commit flags
  commit=$(rustc -vV | sed -n 's/^commit-hash: //p')
  flags=(
    "--remap-path-prefix=$cargo_home=/cargo"
    "--remap-path-prefix=$sysroot=/rust"
    "--remap-path-prefix=$sysroot/lib/rustlib/src/rust=/rustc/$commit"
    "--remap-path-prefix=$root=/studio"
  )
  RUSTC_WRAPPER='' RUSTC_WORKSPACE_WRAPPER='' CARGO_ENCODED_RUSTFLAGS=$(IFS=$'\x1f'; echo "${flags[*]}") cargo build \
    -p playdqmj1-music-wasm -p playdqmj1-music-worklet --target wasm32-unknown-unknown --profile web --locked \
    --target-dir "$target"
}

(cd "$root" && build_modules)

mkdir "$staged"
for module in playdqmj1_music_wasm playdqmj1_music_worklet; do
  "$tools/$bindgen/wasm-bindgen" --target web --out-dir "$staged" \
    "$target/wasm32-unknown-unknown/web/$module.wasm"
  "$tools/$binaryen/bin/wasm-opt" -Oz --strip-debug --enable-bulk-memory \
    --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals \
    --enable-reference-types --enable-multivalue "$staged/${module}_bg.wasm" -o "$staged/${module}_bg.wasm"
done
"$root/scripts/check-local-paths.sh" "$cargo_home:$sysroot:$root:$tools" "$staged"/*.*
node "$root/web/shared/licenses.ts" "$root" "$tools/licenses" "$staged/crates.tsv"

rm -rf "${music:?}/engine" "${music:?}/public/licenses"
mv "$staged" "$music/engine"
mv "$tools/licenses" "$music/public/licenses"

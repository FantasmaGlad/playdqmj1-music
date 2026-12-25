# Contributing

The rules are those of PlayDQMJ1: [FantasmaGlad/playdqmj1-client, CONTRIBUTING.md](https://github.com/FantasmaGlad/playdqmj1-client/blob/main/docs/CONTRIBUTING.md). Contributions are accepted under the [MIT license](../LICENSE). Vulnerabilities: [SECURITY.md](SECURITY.md).

No data, text, image or sound of the game enters this repository, apart from the cover art of the readme and of the share images, and the icon that a browser shows beside the title of a page. The ROM of a visitor stays in the browser: no page sends it, or a part of it, to a server.

## Checks

They need [rustup](https://rustup.rs), `cargo-deny`, `clang`, Node.js 24, pnpm, and Linux x86_64 with `curl` and binutils:

```bash
cargo fmt --all --check
cargo fmt --manifest-path fuzz/Cargo.toml --check
cargo clippy --workspace --exclude playdqmj1-music-wasm \
  --all-targets --locked -- -D warnings
CFLAGS_wasm32_unknown_unknown="-I$PWD/crates/mp3/libc/include" \
  cargo clippy -p playdqmj1-music-wasm -p playdqmj1-music-worklet \
  -p playdqmj1-music-mp3 --target wasm32-unknown-unknown \
  --locked -- -D warnings
cargo test --workspace --exclude playdqmj1-music-wasm --locked
cargo deny check
cargo deny --manifest-path fuzz/Cargo.toml check
cargo clippy --manifest-path fuzz/Cargo.toml \
  --all-targets --locked -- -D warnings
scripts/build-wasm.sh
pnpm install --frozen-lockfile
pnpm audit
pnpm run typecheck
pnpm run test
pnpm run build
pnpm exec playwright install chromium firefox
pnpm run test:browser
```

With a European ROM of your own, given by an absolute path, the remaining tests run too:

```bash
export PLAYDQMJ1_ROM_EUR=/roms/game.nds
cargo test --workspace --exclude playdqmj1-music-wasm --locked \
  -- --include-ignored
```

A page says the same thing in English, French and Japanese: a change of one carries the others. `fuzz/Cargo.lock` follows `Cargo.lock`. The sound engine and the formats come from [playdqmj1-client](https://github.com/FantasmaGlad/playdqmj1-client) and [playdqmj1-core](https://github.com/FantasmaGlad/playdqmj1-core), at the revisions that `Cargo.toml` pins.

[/api/](https://music.dqmj1.wiki/api/), the OpenRPC document and the JSON Schema are written from `crates/control/schema/music-v2.json` and `web/music/src/page-manual.ts`, and [/cli/](https://music.dqmj1.wiki/cli/) from the files of `crates/music-cli/`. A change of a command changes the first two: tests run each refusal and each event that they give.

## Build

`scripts/build-wasm.sh` compiles LAME, the MP3 encoder, to a module of its own, with a `clang` that it downloads and checks. `crates/mp3/libc/` gives LAME the few functions of a C library that it calls there.

`pnpm run package` writes the archive of the site and its bill of materials to `dist/release/`. It needs the exact Node.js that `package.json` pins and a tree without uncommitted files.

`pnpm run share` draws the images of `web/music/public/share/`, which a link to a page shows, from the texts of `site.ts`. The files of `scripts/share/` are the same in each repository that has a site. Its font, under its own [license](../scripts/share/OFL.txt), holds the letters in use: `subset.py` adds one.

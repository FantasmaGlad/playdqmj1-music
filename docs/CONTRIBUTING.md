# Contributing

The rules are those of PlayDQMJ1: [FantasmaGlad/playdqmj1-client, CONTRIBUTING.md](https://github.com/FantasmaGlad/playdqmj1-client/blob/main/docs/CONTRIBUTING.md). Contributions are accepted under the [MIT license](../LICENSE). Vulnerabilities: [SECURITY.md](SECURITY.md).

The checks a pull request must pass are the jobs of [ci.yml](../.github/workflows/ci.yml). Those that apply to the code need [rustup](https://rustup.rs), `cargo-deny`, Node.js 24 and pnpm:

```bash
cargo fmt --all --check
cargo fmt --manifest-path fuzz/Cargo.toml --check
cargo clippy --workspace --exclude playdqmj1-music-wasm \
  --all-targets --locked -- -D warnings
cargo clippy -p playdqmj1-music-wasm -p playdqmj1-music-worklet \
  --target wasm32-unknown-unknown --locked -- -D warnings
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

`scripts/build-wasm.sh` runs on Linux x86_64, with `curl` and the `strings` of binutils. With a European ROM of your own, `PLAYDQMJ1_ROM_EUR=/roms/game.nds cargo test --workspace --exclude playdqmj1-music-wasm --locked -- --include-ignored` runs the remaining tests. The path is absolute.

`pnpm run package` needs the exact Node.js that `package.json` pins and a tree without uncommitted files. It builds the modules and the site, then writes to `dist/release/` the archive of the site and its bill of materials. The published site and the releases come from this command. CI runs it in two directories and compares the results. A weekly workflow rebuilds the latest release from its tag and compares it with the published files.

## Game data

The ROM comes from the visitor and stays in the browser: no page sends it, or a part of it, to a server. No byte of the ROM, text, image or sound of the game enters this repository, apart from the cover art of the readme. A test builds the bytes it reads.

## Layout

| Folder | Content |
| :--- | :--- |
| `crates/` | The Rust workspace |
| `web/shared/` | The generator, the texts and the styles that every site shares |
| `web/music/` | [music.dqmj1.wiki](https://music.dqmj1.wiki) |

`scripts/build-wasm.sh` writes the WebAssembly modules to `web/music/engine/`, and the licenses of what they link to `web/music/public/licenses/`.

A site declares its address, its texts in English, French and Japanese, and its entries in `site.ts`. `pnpm run build` writes it to `dist/`, with each script, style and WebAssembly module under the hash of its content. A page in one language says the same thing in the others: a change of one carries the others.

The sound engine and the formats come from [playdqmj1-client](https://github.com/FantasmaGlad/playdqmj1-client) and [playdqmj1-core](https://github.com/FantasmaGlad/playdqmj1-core), at the revisions that `Cargo.toml` pins. `fuzz/Cargo.lock` follows `Cargo.lock`: a change of one carries the other.

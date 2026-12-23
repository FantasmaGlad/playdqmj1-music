# Contributing

The rules are those of PlayDQMJ1: [FantasmaGlad/playdqmj1-client, CONTRIBUTING.md](https://github.com/FantasmaGlad/playdqmj1-client/blob/main/docs/CONTRIBUTING.md). Contributions are accepted under the [MIT license](../LICENSE). Vulnerabilities: [SECURITY.md](SECURITY.md).

The checks a pull request must pass here need [rustup](https://rustup.rs), `cargo-deny`, Node.js 24 and pnpm:

```bash
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo deny check
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run test
pnpm run build
```

## Game data

The ROM comes from the visitor and stays in the browser: no page sends it, or a part of it, to a server. No byte of the ROM, text, image or sound of the game enters this repository, apart from the cover art of the readme. A test builds the bytes it reads.

## Layout

| Folder | Content |
| :--- | :--- |
| `crates/` | The Rust workspace |
| `web/shared/` | The generator, the texts and the styles that every site shares |
| `web/music/` | [music.dqmj1.wiki](https://music.dqmj1.wiki) |

A site declares its address, its texts in English, French and Japanese, and its entries in `site.ts`. `pnpm run build` writes it to `dist/`, with each script, style and WebAssembly module under the hash of its content. A page in one language says the same thing in the others: a change of one carries the others.

The sound engine and the formats come from [playdqmj1-client](https://github.com/FantasmaGlad/playdqmj1-client) and [playdqmj1-core](https://github.com/FantasmaGlad/playdqmj1-core), at the revisions that `Cargo.toml` pins.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { escape } from "../../shared/escape.ts";
import { SOURCE } from "../../shared/links.ts";
import type { Command, REASONS } from "./commands.ts";
import { ENGINE_COMMANDS, ERRORS, WRITTEN_FILES } from "./commands.ts";
import { code, lines, parametersOf, table } from "./schema-view.ts";
import { PATHS } from "./standards.ts";

const CRATE = join(import.meta.dirname, "../../../crates/music-cli");
const read = (path: string): string => readFileSync(join(CRATE, path), "utf8");

const BUILD = `git clone ${SOURCE}.git
cd playdqmj1-music
cargo build --release --locked -p playdqmj1-music-cli
target/release/playdqmj1-music --help`;

type Own = { readonly reasons: typeof REASONS; readonly methods: readonly Command[] };
const OWN = JSON.parse(read("src/methods.json")) as Own;

const ownMethod = ({ name, help, params, example }: Command): string => `<section id="${name}">
<h3>${name}</h3>
<p>${escape(help)}</p>
${lines(JSON.stringify({ jsonrpc: "2.0", id: 1, method: name, params: example }))}
${parametersOf(params)}
</section>`;

export function cliPage(): string {
  return `<article class="document">
<h1>playdqmj1-music</h1>
<p>The engine of the <a href="/">music workshop</a>, as a command for a terminal or a script. It writes songs to ${WRITTEN_FILES} files, needs no browser and plays no sound.</p>
<h2 id="build">Build</h2>
<p>There is no download: the command is built from the <a href="${SOURCE}">source code</a>, with <a href="https://rustup.rs">rustup</a>.</p>
${lines(BUILD)}
<h2 id="usage">Usage</h2>
${lines(read("src/usage.txt"))}
<h2 id="options">Formats and options of an export</h2>
${lines(read("example/options.txt"))}
<h2 id="example">Examples</h2>
<p>A song that the workshop saved, then songs of a ROM of your own:</p>
${lines(read("example/commands.txt"))}
<h2 id="requests">Requests</h2>
<p>Without an argument, it takes the ${ENGINE_COMMANDS.length} <a href="${PATHS.api}#engine">commands of the engine</a> and ${OWN.methods.length} of its own, for the files. A request is one line of JSON-RPC 2.0. The <a href="${PATHS.schema}">JSON Schema</a> describes every request of the engine.</p>
${table(["Code", "Meaning"], ERRORS.map(({ code: number, help }) => [code(String(number)), escape(help)]))}
<p>The <a href="${PATHS.api}#refusals">reasons of a refusal</a> are those of the engine, and these:</p>
${table(["Reason", "Meaning"], OWN.reasons.map(({ reason, help }) => [code(reason), escape(help)]))}
${OWN.methods.map(ownMethod).join("\n")}
<h2 id="lines">Example of requests</h2>
<p>These lines, in ${code("requests.jsonl")}, write two notes, keep the song and export it:</p>
${lines(read("example/requests.jsonl"))}
${lines("playdqmj1-music < requests.jsonl")}
<p>It answers the requests that have an id:</p>
${lines(read("example/answers.jsonl"))}
</article>`;
}

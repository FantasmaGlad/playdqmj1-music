import { readFileSync } from "node:fs";
import { join } from "node:path";
import { escape } from "../../shared/escape.ts";
import { SOURCE } from "../../shared/links.ts";
import { ENGINE_COMMANDS, ERRORS } from "./commands.ts";
import { code, lines, table } from "./schema-view.ts";
import { PATHS } from "./standards.ts";

const CRATE = join(import.meta.dirname, "../../../crates/music-cli");
const read = (path: string): string => readFileSync(join(CRATE, path), "utf8");

const BUILD = `git clone ${SOURCE}.git
cd playdqmj1-studio
cargo build --release --locked -p playdqmj1-music-cli
target/release/playdqmj1-music --help`;

export function cliPage(): string {
  return `<article class="document">
<h1>playdqmj1-music</h1>
<p>The engine of the <a href="/">music workshop</a>, as a command for a terminal or a script. It takes the ${ENGINE_COMMANDS.length} <a href="${PATHS.api}#engine">commands of the engine</a>, makes a WAV file and needs no browser. It plays no sound.</p>
<h2 id="build">Build</h2>
<p>There is no download: the command is built from the <a href="${SOURCE}">source code</a>, with <a href="https://rustup.rs">rustup</a>.</p>
${lines(BUILD)}
<h2 id="usage">Usage</h2>
${lines(read("src/usage.txt"))}
<h2 id="requests">Requests</h2>
<p>A request is one line of JSON-RPC 2.0. An empty line is skipped. A request without an id runs and has no response, even when it is refused. The <a href="${PATHS.schema}">JSON Schema</a> describes every request, and the <a href="${PATHS.api}#refusals">reasons of a refusal</a> are those of the page. The events of the page are not written.</p>
${table(["Code", "Meaning"], ERRORS.map(({ code: number, help }) => [code(String(number)), escape(help)]))}
<h2 id="example">Example</h2>
<p>These lines, in ${code("requests.jsonl")}, write two notes and start an export:</p>
${lines(read("example/requests.jsonl"))}
<p>This command writes the sound to ${code("notes.wav")}:</p>
${lines("playdqmj1-music --export notes.wav < requests.jsonl")}
<p>It answers the three requests that have an id:</p>
${lines(read("example/answers.jsonl"))}
<p>With ${code("--rom game.nds")}, a song can also use the instruments of a ROM of your own.</p>
</article>`;
}

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { escape } from "../../shared/escape.ts";
import type { Command } from "./commands.ts";
import { ALL_REASONS, COMMANDS, ENGINE_COMMANDS, ERRORS, EVENTS, groupOf, PAGE_COMMANDS, SHAPES } from "./commands.ts";
import { ANNOUNCEMENT } from "../src/api.ts";
import { code, lines, link, parametersOf, shapeOf, table } from "./schema-view.ts";
import { PATHS } from "./standards.ts";

export const EXAMPLE = readFileSync(join(import.meta.dirname, "example.js"), "utf8");

export const MEMBERS = {
  request: ["request({ method, params })", `Runs a command and returns a promise of its result. ${code("params")} may be left out when no field is required.`],
  describe: ["describe()", "Returns a promise of every command that this page lists, as data: name, help, parameters, result, example, reasons and events."],
  on: ["on(event, listener)", `Calls ${code("listener")} with the parameters of each event of this name, and returns a function that stops it.`],
  loadRom: ["loadRom(file)", `Runs ${link("rom.load")} with a File, a Blob or an ArrayBuffer.`],
  takeExport: ["takeExport()", `Runs ${link("export.take")}: a Blob of the last finished export, or null.`],
  ready: ["ready", "A promise that settles once the page has opened the ROM and the song that the browser keeps. It is rejected with the cause when the page cannot start."],
} as const;

const GROUPS: Readonly<Record<string, string>> = {
  manual: "The commands themselves", rom: "ROM", song: "Song", track: "Tracks", note: "Notes", setting: "Settings", transport: "Playback", export: "Export", budget: "Limits of the console",
  view: "View", clipboard: "Clipboard", project: "Kept songs", file: "Files",
};

function valueText(value: unknown): string {
  if (value instanceof Blob) return "file";
  if (Array.isArray(value)) return `[${value.map(valueText).join(", ")}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const fields = Object.entries(value).map(([name, each]) => (each instanceof Blob ? name : `${name}: ${valueText(each)}`));
  return fields.length === 0 ? "{}" : `{ ${fields.join(", ")} }`;
}

function call({ name, example }: Command): string {
  const params = Object.keys(example).length === 0 ? "" : `, params: ${valueText(example)}`;
  return `await music.request({ method: ${JSON.stringify(name)}${params} });`;
}

const linksTo = (names: readonly string[], prefix = ""): string => (names.length === 0 ? "none" : names.map((name) => link(`${prefix}${name}`, name)).join(", "));

function commandSection(command: Command): string {
  const { name, help, params, result, reasons, events } = command;
  return `<section id="${name}" class="command">
<h4><a href="#${name}">${name}</a></h4>
<p>${escape(help)}</p>
${lines(call(command))}
<h5>Parameters</h5>
${parametersOf(params)}
<h5>Result</h5>
${shapeOf(result)}
<p>Reasons of a refusal: ${linksTo(reasons)}. Events: ${linksTo(events, "event-")}.</p>
</section>`;
}

function groupsOf(commands: readonly Command[]): [title: string, commands: Command[]][] {
  const groups = Map.groupBy(commands, groupOf);
  return [...groups].map(([name, each]) => [GROUPS[name] ?? name, each]);
}

const contents = (commands: readonly Command[]): string =>
  groupsOf(commands).map(([title, each]) => `<li>${title}: ${each.map(({ name }) => link(name)).join(", ")}</li>`).join("\n");

const reference = (commands: readonly Command[]): string =>
  groupsOf(commands).map(([title, each]) => `<h3>${title}</h3>\n${each.map(commandSection).join("\n")}`).join("\n");

function introduction(): string {
  return `<h1>API of the music workshop</h1>
<p>Every button of the <a href="/">music workshop</a> runs a command, and a script of the page can run the same ones. They work in the browser of the visitor: no server answers them, and neither the ROM nor the song leaves the page.</p>
<ul>
<li><a href="${PATHS.openrpc}">OpenRPC document</a> of the commands</li>
<li><a href="${PATHS.schema}">JSON Schema</a> of a request, of each result and of each event</li>
<li><a href="${PATHS.catalog}">API catalog</a> of this site, RFC 9727</li>
<li><a href="${PATHS.cli}">Command line</a> that takes the commands of the engine</li>
</ul>
<h2 id="start">Start</h2>
<p>The page sets ${code("window.playdqmj1Music")}, then dispatches the event ${code(ANNOUNCEMENT)} on ${code("window")}. This script waits for it, writes two notes and makes a WAV file of them.</p>
${lines(EXAMPLE)}
${table(["Member", "Effect"], Object.values(MEMBERS).map(([signature, effect]) => [code(signature), effect]))}`;
}

function answers(): string {
  return `<h2 id="refusals">Refusals</h2>
<p>A refused command leaves the song, the playback and the view as they are, and rejects its promise with an error, whose ${code("code")} and ${code("reason")} are below and whose ${code("message")} gives the detail. A reason may be null. A command of the page refuses a wrong parameter with the code -32602 and a reason, ${code("unsupported")} for a field that it does not know. A command can also fail for a cause outside it, such as a lack of room or of sound: that error has no code.</p>
${table(["Code", "Meaning"], ERRORS.map(({ code: number, help }) => [code(String(number)), escape(help)]))}
${table(["Reason", "Meaning"], ALL_REASONS.map(({ reason, help }) => [`<span id="${reason}">${code(reason)}</span>`, escape(help)]))}
<h2 id="events">Events</h2>
${EVENTS.map(({ name, help, params }) => `<section id="event-${name}">\n<h3>${name}</h3>\n<p>${escape(help)}</p>\n${shapeOf(params)}\n</section>`).join("\n")}`;
}

export function apiPage(): string {
  const shapes = Object.entries(SHAPES).map(([name, shape]) => `<section id="${name}">\n<h3>${name}</h3>\n${shapeOf(shape)}\n</section>`);
  return `<article class="document">
${introduction()}
<h2 id="commands">Commands</h2>
<p>A step is a 48th of a quarter note. ${COMMANDS.length} commands: the page and the command line take those of the engine, the page alone takes its own.</p>
<nav aria-label="Commands">
<ul>
${contents(ENGINE_COMMANDS)}
${contents(PAGE_COMMANDS)}
</ul>
</nav>
${answers()}
<h2 id="objects">Objects</h2>
${shapes.join("\n")}
<h2 id="engine">Commands of the engine</h2>
${reference(ENGINE_COMMANDS)}
<h2 id="page">Commands of the page</h2>
${reference(PAGE_COMMANDS)}
</article>`;
}

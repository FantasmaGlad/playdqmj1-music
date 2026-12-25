import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { escape } from "../../shared/escape.ts";
import { apiPage, EXAMPLE, MEMBERS } from "../docs/api-page.ts";
import { cliPage } from "../docs/cli-page.ts";
import type { Schema } from "../docs/commands.ts";
import { ALL_REASONS, COMMANDS, ENGINE_COMMANDS, ERRORS, EVENTS, EXPORTS, followed, SHAPES } from "../docs/commands.ts";
import { PATHS } from "../docs/standards.ts";
import { MUSIC } from "../site.ts";
import type { ExportStatus } from "../src/engine/contract.ts";
import { bench } from "./bench.ts";
import { plainText } from "./plain-text.ts";
import { realBench } from "./real.ts";

const API = apiPage();
const CLI = cliPage();
const between = (html: string, id: string): string => new RegExp(`<section id="${id.replaceAll(".", "\\.")}"[^>]*>(.*?)</section>`, "s").exec(html)?.[1] ?? assert.fail(`no ${id}`);
const linked = (html: string, title: string): string[] => [...(new RegExp(`${title}: (.*?)\\.(?: |</p>)`, "s").exec(html)?.[1] ?? "").matchAll(/<code>([^<]+)<\/code>/g)].map(([, name = ""]) => name);

function factsOf(schema: Schema): string[] {
  const { $ref, properties = {}, items, oneOf = [], description, minimum, maximum, maxLength, maxItems, enum: values = [] } = schema;
  const numbers = [minimum, maximum, maxItems].flatMap((value) => (value === undefined ? [] : [value.toLocaleString("en-US")]));
  const own = [...numbers, ...(maxLength === undefined ? [] : [String(maxLength)]), ...($ref === undefined ? [] : [$ref]), ...(description === undefined ? [] : [description]), ...values.map((value) => JSON.stringify(value))];
  const constant = ["const", "default"].flatMap((name) => (name in schema ? [JSON.stringify(schema[name as "const" | "default"])] : []));
  return [...own, ...constant, ...Object.keys(properties), ...[...Object.values(properties), ...(items ? [items] : []), ...oneOf].flatMap(factsOf)];
}

test("the reference has a section for each command, with every field, bound, refusal and event of the contract", () => {
  assert.deepEqual([...API.matchAll(/<section id="([^"]+)" class="command">/g)].map(([, name]) => name), COMMANDS.map(({ name }) => name));
  for (const { name, help, params, result, reasons, events } of COMMANDS) {
    const section = between(API, name);
    assert.ok(section.includes(`<p>${escape(help)}</p>`), name);
    for (const fact of [...factsOf(params), ...factsOf(result)]) assert.ok(plainText(section).includes(fact), `${name}: ${fact}`);
    assert.deepEqual(linked(section, "Reasons of a refusal"), [...reasons], name);
    assert.deepEqual(linked(section, "Events"), [...events], name);
    assert.ok(plainText(section).includes(`method: "${name}"`), name);
  }
});

test("the reference gives the values and the default that the engine has for each option of an export", async () => {
  const { api } = await realBench(false);
  let told = 0;
  for (const name of ["export.start", "export.estimate"]) {
    const forms = [...between(API, name).matchAll(/<li>(.*?)<\/li>/g)].map(([, form = ""]) => form.split("<br>").map(plainText));
    assert.equal(forms.length, EXPORTS.length);
    for (const [index, { options: { properties = {} } }] of EXPORTS.map(({ options, ...each }) => ({ ...each, options: followed(options) })).entries()) {
      const format = properties["format"]?.const;
      const { options = {} } = await api.request<ExportStatus>({ method: "export.start", params: { format, ...("artist" in properties && { artist: "Someone" }) } });
      await api.request({ method: "export.cancel" });
      assert.deepEqual(Object.keys(options).sort(), Object.keys(properties).sort());
      for (const [field, value] of Object.entries(options)) {
        const row = forms[index]?.find((each) => each.startsWith(`${field}: `)) ?? assert.fail(`${name}: ${field}`);
        const { description = "", default: known, enum: values = [], minimum, maximum } = followed(properties[field] ?? {});
        for (const fact of [description, ...values.map((each) => JSON.stringify(each)), ...[minimum, maximum].flatMap((each) => each ?? [])]) assert.ok(row.includes(String(fact)), `${field}: ${String(fact)}`);
        assert.equal(row.includes(`Default: ${JSON.stringify(value)}.`), known !== undefined, `${field}: ${row}`);
        told += 1;
      }
    }
  }
  assert.ok(told >= 28, String(told));
});

test("the reference says which field is required", () => {
  const rows = (name: string): (string | undefined)[][] => [...(between(API, name).split("<h5>Result</h5>")[0] ?? "").matchAll(/<tr><th scope="row"><code>([^<]+)<\/code><\/th><td>.*?<\/td><td>(yes|no)<\/td><\/tr>/g)].map(([, field, isRequired]) => [field, isRequired]);
  assert.deepEqual(rows("note.update"), [["track", "yes"], ["notes", "yes"], ["notes[].id", "yes"], ["notes[].at", "no"], ["notes[].key", "no"], ["notes[].velocity", "no"], ["notes[].length", "no"]]);
  assert.deepEqual(rows("transport.play"), [["from", "no"]]);
  assert.deepEqual(rows("setting.set"), [["track", "yes"], ["at", "yes"]]);
  assert.equal(between(API, "setting.set").match(/<code>name<\/code>: /g)?.length, ENGINE_COMMANDS.find(({ name }) => name === "setting.set")?.params.oneOf?.length);
});

test("the reference explains each object, each event, each code and each reason", () => {
  for (const [name, shape] of Object.entries(SHAPES)) for (const fact of factsOf(shape)) assert.ok(plainText(between(API, name)).includes(fact), `${name}: ${fact}`);
  for (const { name, help, params } of EVENTS) for (const fact of [help, ...factsOf(params)]) assert.ok(plainText(between(API, `event-${name}`)).includes(fact), `${name}: ${fact}`);
  for (const { code, help } of ERRORS) for (const page of [API, CLI]) assert.ok(plainText(page).includes(`${code}${help}`), String(code));
  for (const { reason, help } of ALL_REASONS) assert.ok(API.includes(`<span id="${reason}"><code>${reason}</code></span></th><td>${escape(help)}</td>`), reason);
});

test("a link of a document leads to a part of it or to what the site publishes", () => {
  const published = new Set(["/", ...MUSIC.documents.pages.map(({ path }) => path), ...Object.keys(MUSIC.files)]);
  for (const html of [API, CLI]) {
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(([, id = ""]) => id);
    assert.equal(new Set(ids).size, ids.length);
    for (const [, href = ""] of html.matchAll(/ href="([^"]+)"/g)) {
      const [path = "", part = ""] = href.split("#");
      if (path === "") assert.ok(ids.includes(part), href);
      else if (path.startsWith("/")) assert.ok(published.has(path) && (part === "" || API.includes(` id="${part}"`)), href);
      else assert.match(href, /^https:\/\/(?:github\.com\/FantasmaGlad\/|rustup\.rs)/);
    }
  }
});

test("the documented members are those of the page, and no other", async () => {
  const { api } = await bench();
  assert.deepEqual(Object.keys(MEMBERS).sort(), Object.keys(api).sort());
  for (const [name, [signature]] of Object.entries(MEMBERS)) assert.ok(signature.startsWith(name) && plainText(API).includes(signature), name);
  assert.ok(plainText(API).includes(EXAMPLE.trimEnd()));
});

test("the page of the command announces each kind of file that it writes", () => {
  const { description = "" } = MUSIC.documents.pages.find(({ path }) => path === PATHS.cli) ?? {};
  const lead = /<h1>[^]*?<p>([^]*?)<\/p>/.exec(CLI)?.[1] ?? "";
  for (const text of [description, plainText(lead)]) for (const kind of [...EXPORTS.map(({ name }) => name), "ZIP"]) assert.match(text, new RegExp(`\\b${kind}\\b`));
  assert.ok(description.length >= 50 && description.length <= 160, String(description.length));
});

test("each README and each description of the workshop name the formats that it writes", () => {
  const root = join(import.meta.dirname, "../../..");
  const names = EXPORTS.map(({ name }) => name);
  for (const path of ["README.md", "docs/README.fr.md", "docs/README.ja.md"]) {
    const text = readFileSync(join(root, path), "utf8").replaceAll("ニンテンドー DS", "Nintendo DS");
    for (const name of [...names, "ZIP", "SDAT", "SSEQ", "SBNK", "SWAR"]) assert.match(text, new RegExp(`\\b${name}\\b`), path);
  }
  for (const [code, { description }] of Object.entries(MUSIC.texts)) assert.match(description, /Nintendo DS|ニンテンドー DS/, code);
});

test("the page of the command shows the usage and the example that its own tests run", () => {
  const read = (path: string): string => readFileSync(join(import.meta.dirname, "../../../crates/music-cli", path), "utf8").trimEnd();
  for (const path of ["src/usage.txt", "example/options.txt", "example/commands.txt", "example/requests.jsonl", "example/answers.jsonl"]) assert.ok(plainText(CLI).includes(read(path)), path);
  const { methods, reasons } = JSON.parse(read("src/methods.json")) as { methods: { name: string; help: string }[]; reasons: { reason: string; help: string }[] };
  for (const { name, help } of methods) assert.ok(plainText(between(CLI, name)).includes(help), name);
  for (const { reason, help } of reasons) assert.ok(plainText(CLI).includes(`${reason}${help}`), reason);
});

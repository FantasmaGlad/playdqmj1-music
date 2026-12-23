import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { escape } from "../../shared/escape.ts";
import { apiPage, EXAMPLE, MEMBERS } from "../docs/api-page.ts";
import { cliPage } from "../docs/cli-page.ts";
import type { Schema } from "../docs/commands.ts";
import { ALL_REASONS, COMMANDS, ENGINE_COMMANDS, ERRORS, EVENTS, SHAPES } from "../docs/commands.ts";
import { MUSIC } from "../site.ts";
import { bench } from "./bench.ts";

const API = apiPage();
const CLI = cliPage();
const text = (html: string): string => html.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const between = (html: string, id: string): string => new RegExp(`<section id="${id.replaceAll(".", "\\.")}"[^>]*>(.*?)</section>`, "s").exec(html)?.[1] ?? assert.fail(`no ${id}`);
const linked = (html: string, title: string): string[] => [...(new RegExp(`${title}: (.*?)\\.(?: |</p>)`, "s").exec(html)?.[1] ?? "").matchAll(/<code>([^<]+)<\/code>/g)].map(([, name = ""]) => name);

function factsOf(schema: Schema): string[] {
  const { $ref, properties = {}, items, oneOf = [], description, minimum, maximum, maxLength, maxItems, enum: values = [] } = schema;
  const numbers = [minimum, maximum, maxItems].flatMap((value) => (value === undefined ? [] : [value.toLocaleString("en-US")]));
  const own = [...numbers, ...(maxLength === undefined ? [] : [String(maxLength)]), ...($ref === undefined ? [] : [$ref]), ...(description === undefined ? [] : [description]), ...values.map((value) => JSON.stringify(value))];
  const constant = "const" in schema ? [JSON.stringify(schema.const)] : [];
  return [...own, ...constant, ...Object.keys(properties), ...[...Object.values(properties), ...(items ? [items] : []), ...oneOf].flatMap(factsOf)];
}

test("the reference has a section for each command, with every field, bound, refusal and event of the contract", () => {
  assert.deepEqual([...API.matchAll(/<section id="([^"]+)" class="command">/g)].map(([, name]) => name), COMMANDS.map(({ name }) => name));
  for (const { name, help, params, result, reasons, events } of COMMANDS) {
    const section = between(API, name);
    assert.ok(section.includes(`<p>${escape(help)}</p>`), name);
    for (const fact of [...factsOf(params), ...factsOf(result)]) assert.ok(text(section).includes(fact), `${name}: ${fact}`);
    assert.deepEqual(linked(section, "Reasons of a refusal"), [...reasons], name);
    assert.deepEqual(linked(section, "Events"), [...events], name);
    assert.ok(text(section).includes(`method: "${name}"`), name);
  }
});

test("the reference says which field is required", () => {
  const rows = (name: string): (string | undefined)[][] => [...(between(API, name).split("<h5>Result</h5>")[0] ?? "").matchAll(/<tr><th scope="row"><code>([^<]+)<\/code><\/th><td>.*?<\/td><td>(yes|no)<\/td><\/tr>/g)].map(([, field, isRequired]) => [field, isRequired]);
  assert.deepEqual(rows("note.update"), [["track", "yes"], ["notes", "yes"], ["notes[].id", "yes"], ["notes[].at", "no"], ["notes[].key", "no"], ["notes[].velocity", "no"], ["notes[].length", "no"]]);
  assert.deepEqual(rows("transport.play"), [["from", "no"]]);
  assert.deepEqual(rows("setting.set"), [["track", "yes"], ["at", "yes"]]);
  assert.equal(between(API, "setting.set").match(/<code>name<\/code>: /g)?.length, ENGINE_COMMANDS.find(({ name }) => name === "setting.set")?.params.oneOf?.length);
});

test("the reference explains each object, each event, each code and each reason", () => {
  for (const [name, shape] of Object.entries(SHAPES)) for (const fact of factsOf(shape)) assert.ok(text(between(API, name)).includes(fact), `${name}: ${fact}`);
  for (const { name, help, params } of EVENTS) for (const fact of [help, ...factsOf(params)]) assert.ok(text(between(API, `event-${name}`)).includes(fact), `${name}: ${fact}`);
  for (const { code, help } of ERRORS) for (const page of [API, CLI]) assert.ok(text(page).includes(`${code}${help}`), String(code));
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
  for (const [name, [signature]] of Object.entries(MEMBERS)) assert.ok(signature.startsWith(name) && text(API).includes(signature), name);
  assert.ok(text(API).includes(EXAMPLE.trimEnd()));
});

test("the page of the command shows the usage and the example that its own tests run", () => {
  const read = (path: string): string => readFileSync(join(import.meta.dirname, "../../../crates/music-cli", path), "utf8").trimEnd();
  for (const path of ["src/usage.txt", "example/requests.jsonl", "example/answers.jsonl"]) assert.ok(text(CLI).includes(read(path)), path);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { COMMANDS, ENGINE_COMMANDS, EVENTS, PAGE_COMMANDS, variantsOf } from "../docs/commands.ts";
import { apiCatalog, CATALOG_TYPE, openrpc, PATHS, requestSchema } from "../docs/standards.ts";
import { MUSIC } from "../site.ts";
import { faultsOf, OPENRPC } from "./standards/validate.ts";

type Descriptor = { readonly name: string; readonly required: boolean; readonly schema: Record<string, unknown> };
type Method = { readonly name: string; readonly params: readonly Descriptor[]; readonly errors?: readonly { code: number; data: { reason: string[] } }[]; readonly "x-events": readonly string[] };
type Definitions = { readonly $defs: Readonly<Record<string, object>>; readonly $id: string };

const DOCUMENT = JSON.parse(openrpc()) as { methods: Method[] };
const REQUEST = JSON.parse(requestSchema()) as Definitions & Record<string, unknown>;
const read = (path: string): string => readFileSync(join(import.meta.dirname, "../../..", path), "utf8");

test("the OpenRPC document is valid for the published meta-schema of its version", () => {
  assert.deepEqual(faultsOf(DOCUMENT, OPENRPC), []);
  for (const wrong of [{ ...DOCUMENT, openrpc: "9.0.0" }, { ...DOCUMENT, other: 1 }, { ...DOCUMENT, methods: [{ name: "a" }] }, { ...DOCUMENT, methods: [{ name: "a", params: [{ name: "b", schema: { type: "text" } }] }] }]) {
    assert.notDeepEqual(faultsOf(wrong, OPENRPC), []);
  }
});

test("the OpenRPC document has each command once, with its fields, its refusals and its events", () => {
  assert.deepEqual(DOCUMENT.methods.map(({ name }) => name), COMMANDS.map(({ name }) => name));
  for (const [index, { name, params, reasons, events }] of COMMANDS.entries()) {
    const method = DOCUMENT.methods[index] ?? assert.fail();
    const variants = variantsOf(params);
    assert.deepEqual(method.params.map((each) => each.name).sort(), [...new Set(variants.flatMap(({ properties = {} }) => Object.keys(properties)))].sort(), name);
    for (const field of method.params) assert.equal(field.required, variants.every(({ required = [] }) => required.includes(field.name)), `${name}.${field.name}`);
    assert.deepEqual(method.params.map(({ required }) => required), method.params.map(({ required }) => required).sort((a, b) => Number(b) - Number(a)), name);
    assert.deepEqual([...new Set(method.errors?.flatMap(({ data }) => data.reason))].sort(), [...reasons].sort(), name);
    assert.equal(new Set(method.errors?.map(({ code }) => code)).size, method.errors?.length, name);
    assert.deepEqual(method["x-events"], [...events], name);
  }
});

test("the schema takes the example of each command of the engine, and refuses what it does not have", () => {
  const schema = REQUEST as unknown as Parameters<typeof faultsOf>[1];
  for (const { name, example, params } of ENGINE_COMMANDS) {
    const request = { jsonrpc: "2.0", id: 1, method: name, params: example };
    assert.deepEqual(faultsOf(request, schema), [], name);
    assert.notDeepEqual(faultsOf({ ...request, params: { ...example, other: 1 } }, schema), [], name);
    if (params.oneOf || (params.required ?? []).length > 0) assert.notDeepEqual(faultsOf({ jsonrpc: "2.0", method: name }, schema), [], name);
  }
  assert.notDeepEqual(faultsOf({ jsonrpc: "2.0", id: 1, method: "nothing" }, schema), []);
  const names = [...COMMANDS.flatMap(({ name }) => [`${name}.params`, `${name}.result`]), ...EVENTS.map(({ name }) => `${name}.event`)];
  for (const name of names) assert.ok(Object.hasOwn(REQUEST.$defs, name), name);
  for (const [, name = ""] of requestSchema().matchAll(/"\$ref": "#\/\$defs\/([^"]+)"/g)) assert.ok(Object.hasOwn(REQUEST.$defs, name), name);
  assert.equal(REQUEST.$id, `https://${MUSIC.host}${PATHS.schema}`);
});

test("the API catalog is a set of links to what the site publishes", () => {
  type Target = { href: string; type?: string; hreflang?: string[]; title?: string };
  const { linkset, ...others } = JSON.parse(apiCatalog()) as { linkset: (Record<string, Target[]> & { anchor: unknown })[] };
  assert.deepEqual(Object.keys(others), []);
  const published = new Set(["/", ...MUSIC.documents.pages.map(({ path }) => path), ...Object.keys(MUSIC.files)]);
  const relations = linkset.flatMap(({ anchor, ...links }) => {
    assert.ok(typeof anchor === "string" && published.has(new URL(anchor).pathname));
    return Object.entries(links as Record<string, Target[]>).flatMap(([relation, targets]) => targets.map(({ href, hreflang = [] }) => {
      const { host, pathname } = new URL(href);
      assert.ok(host === MUSIC.host && published.has(pathname), href);
      assert.ok(Array.isArray(hreflang));
      return relation;
    }));
  });
  assert.deepEqual([...new Set(relations)], ["item", "service-desc", "service-doc"]);
});

test("the published site is checked for the media type of the catalog and of the documents", () => {
  const script = read("scripts/check-published.sh");
  const [, pattern = ""] = /\.well-known\/api-catalog\) echo '([^']+)'/.exec(script) ?? [];
  assert.match(CATALOG_TYPE, new RegExp(`^${pattern}$`));
  assert.ok(script.includes("*.json) echo application/json ;;"));
  assert.ok(PAGE_COMMANDS.length > 10);
});

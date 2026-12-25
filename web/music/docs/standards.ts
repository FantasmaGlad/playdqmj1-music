import { PLACED_BY_THE_ENGINE } from "../src/page-manual.ts";
import type { Command, Schema } from "./commands.ts";
import { ENGINE_COMMANDS, ERRORS, EVENTS, fieldsOf, PAGE_COMMANDS, SHAPES, VERSION } from "./commands.ts";

const SITE = "https://music.dqmj1.wiki";
const OPENRPC_VERSION = "1.3.2";
const REFUSED = -32_000;
const INVALID_PARAMETERS = -32_602;

export const PATHS = {
  api: "/api/",
  cli: "/cli/",
  openrpc: "/openrpc.json",
  schema: `/schema/music-v${VERSION}.json`,
  catalog: "/.well-known/api-catalog",
} as const;
export const CATALOG_TYPE = 'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"';

type Json = null | boolean | number | string | readonly Json[] | { readonly [name: string]: Json };

function linked(value: unknown, base: string): Json {
  if (Array.isArray(value)) return value.map((each) => linked(each, base));
  if (typeof value !== "object" || value === null) return value as Json;
  return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, name === "$ref" ? `${base}${String(each)}` : linked(each, base)]));
}

const written = (value: Json): string => `${JSON.stringify(value, null, 2)}\n`;

function definitions(base: string): Record<string, Json> {
  const shapes = Object.entries(SHAPES).map(([name, shape]) => [name, linked(shape, base)]);
  const commands = [...ENGINE_COMMANDS, ...PAGE_COMMANDS].flatMap(({ name, params, result }) => [[`${name}.params`, linked(params, base)], [`${name}.result`, linked(result, base)]]);
  const events = EVENTS.map(({ name, params }) => [`${name}.event`, linked(params, base)]);
  return Object.fromEntries([...shapes, ...commands, ...events]) as Record<string, Json>;
}

const isOptional = ({ oneOf, required = [] }: Schema): boolean => oneOf === undefined && required.length === 0;

function requestOf({ name, help, params }: Command, base: string): Json {
  return {
    title: name,
    description: help,
    type: "object",
    properties: { jsonrpc: { const: "2.0" }, id: { type: ["string", "number", "null"] }, method: { const: name }, params: { $ref: `${base}${name}.params` } },
    required: ["jsonrpc", "method", ...(isOptional(params) ? [] : ["params"])],
  };
}

export function requestSchema(): string {
  const base = "#/$defs/";
  return written({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `${SITE}${PATHS.schema}`,
    title: "Request of the PlayDQMJ1 music workshop",
    description: "A JSON-RPC 2.0 request of the engine. The parameters and the result of each command, and the parameters of each event, are under $defs.",
    oneOf: ENGINE_COMMANDS.map((command) => requestOf(command, base)),
    $defs: definitions(base),
  });
}

function parameter({ name, isRequired, schemas }: ReturnType<typeof fieldsOf>[number], example: unknown, base: string): Json {
  const [first = {}, ...others] = schemas;
  const schema = linked(others.length === 0 ? first : { anyOf: schemas }, base) as Record<string, Json>;
  const examples = example === undefined || example instanceof Blob || "$ref" in schema ? {} : { examples: [example as Json] };
  return { name, required: isRequired, schema: { ...schema, ...examples } };
}

function refusalsOf(tag: string, { name, reasons }: Command): Json[] {
  const isWrong = (reason: string): boolean => tag === "page" && reason === "out_of_range";
  const wrong = reasons.filter(isWrong);
  const refused = reasons.filter((reason) => !isWrong(reason) || PLACED_BY_THE_ENGINE.includes(name));
  return [
    { code: INVALID_PARAMETERS, message: "A parameter is refused.", data: { reason: wrong } },
    { code: REFUSED, message: "The command refused.", data: { reason: refused } },
  ].filter(({ data }) => data.reason.length > 0);
}

function methodOf(tag: string, command: Command, base: string): Json {
  const { name, help, params, example, events } = command;
  return {
    name,
    description: help,
    tags: [{ name: tag }],
    paramStructure: "by-name",
    params: fieldsOf(params).map((field) => parameter(field, example[field.name], base)),
    result: { name: "result", schema: { $ref: `${base}${name}.result` } },
    errors: refusalsOf(tag, command),
    "x-events": events,
    "x-params": { $ref: `${base}${name}.params` },
  };
}

export function openrpc(): string {
  const base = "#/components/schemas/";
  return written({
    openrpc: OPENRPC_VERSION,
    info: {
      title: "PlayDQMJ1 Music",
      version: String(VERSION),
      description:
        "The commands of the music workshop. No server answers them: the page takes them through window.playdqmj1Music.request, and playdqmj1-music takes those tagged engine, one JSON-RPC 2.0 request per line of its standard input, beside a few of its own for the files. x-events names the events that a command causes, x-params the schema of all its parameters together.",
      license: { name: "MIT", url: "https://github.com/FantasmaGlad/playdqmj1-music/blob/main/LICENSE" },
    },
    externalDocs: { description: "Reference of the commands", url: `${SITE}${PATHS.api}` },
    methods: [...ENGINE_COMMANDS.map((each) => methodOf("engine", each, base)), ...PAGE_COMMANDS.map((each) => methodOf("page", each, base))],
    components: {
      schemas: definitions(base),
      errors: Object.fromEntries(ERRORS.map(({ code, help }) => [`E${-code}`, { code, message: help }])),
      tags: {
        engine: { name: "engine", description: "Taken by the page and by playdqmj1-music." },
        page: { name: "page", description: "Taken by the page only." },
      },
    },
  });
}

export function apiCatalog(): string {
  const document = (path: string, title: string): Json => ({ href: `${SITE}${path}`, type: "text/html", hreflang: ["en"], title });
  return written({
    linkset: [
      { anchor: `${SITE}${PATHS.catalog}`, item: [{ href: `${SITE}/`, title: "PlayDQMJ1 Music" }] },
      {
        anchor: `${SITE}/`,
        "service-desc": [
          { href: `${SITE}${PATHS.openrpc}`, type: "application/json", title: "OpenRPC document" },
          { href: `${SITE}${PATHS.schema}`, type: "application/json", title: "JSON Schema of a request" },
        ],
        "service-doc": [document(PATHS.api, "Commands of the page"), document(PATHS.cli, "playdqmj1-music")],
      },
    ],
  });
}

import { escape } from "../../shared/escape.ts";
import type { Schema } from "./commands.ts";
import { fieldsOf, followed, variantsOf } from "./commands.ts";

export const code = (text: string): string => `<code>${escape(text)}</code>`;
export const link = (name: string, label = name): string => `<a href="#${encodeURIComponent(name)}">${code(label)}</a>`;
export const lines = (text: string): string => `<pre><code>${escape(text.trimEnd())}</code></pre>`;

export function table(titles: readonly string[], rows: readonly (readonly [string, ...string[]])[]): string {
  const head = titles.map((title) => `<th scope="col">${escape(title)}</th>`).join("");
  const body = rows.map(([first, ...rest]) => `<tr><th scope="row">${first}</th>${rest.map((cell) => `<td>${cell}</td>`).join("")}</tr>`);
  return `<table>\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body.join("\n")}\n</tbody>\n</table>`;
}

const listed = (values: readonly unknown[]): string => values.map((value) => code(JSON.stringify(value))).join(", ");
const counted = (value: number): string => value.toLocaleString("en-US");

function bounds({ minimum, maximum, multipleOf }: Schema): string {
  const range = minimum === undefined ? "" : maximum === undefined ? `, ${counted(minimum)} or more` : `, ${counted(minimum)} to ${counted(maximum)}`;
  return `${range}${multipleOf === undefined ? "" : `, in steps of ${multipleOf}`}`;
}

function texts({ maxLength, pattern }: Schema): string {
  return `string${maxLength === undefined ? "" : ` of at most ${maxLength} characters`}${pattern === undefined ? "" : `, that matches ${code(pattern)}`}`;
}

function array({ items = {}, maxItems }: Schema): string {
  return `array of ${items.properties ? "objects" : kindOf(items)}${maxItems === undefined ? "" : `, at most ${counted(maxItems)}`}`;
}

export function kindOf(schema: Schema): string {
  const { $ref, type, description, oneOf } = schema;
  if ($ref !== undefined) return link($ref);
  if (oneOf) return oneOf.map(kindOf).join(", or ");
  if ("const" in schema) return listed([schema.const]);
  if (schema.enum) return listed(schema.enum);
  const [kind = "", ...others] = typeof type === "string" ? [type] : (type ?? []);
  if (kind === "") return escape(description ?? "any value");
  const named = kind === "array" ? array(schema) : kind === "string" ? texts(schema) : `${kind}${bounds(schema)}`;
  return [named, ...others].join(", or ");
}

const isPlain = ({ type }: Schema): boolean => type !== undefined && type !== "object" && type !== "array";

function describedOf(schema: Schema): string {
  const { description, default: value, ...rest } = followed(schema);
  if (!isPlain(rest)) return kindOf(schema);
  const named = schema.$ref === undefined ? "" : `${link(schema.$ref)}: `;
  return `${named}${kindOf(rest)}${value === undefined ? "" : `. Default: ${listed([value])}`}${description === undefined ? "" : `. ${escape(description)}`}`;
}

type Row = readonly [string, string, string];

function rowsOf(schema: Schema, before = ""): Row[] {
  return fieldsOf(schema).flatMap(({ name, isRequired, schemas }): Row[] => {
    const [first = {}] = schemas;
    const path = `${before}${name}`;
    const nested = first.items?.properties ? rowsOf(first.items, `${path}[].`) : first.properties ? rowsOf(first, `${path}.`) : [];
    return [[code(path), schemas.map(describedOf).join(", or "), isRequired ? "yes" : "no"], ...nested];
  });
}

function choices(schema: Schema): string {
  const shared = fieldsOf(schema).filter(({ isRequired, schemas }) => isRequired && schemas.length === 1);
  const names = new Set(shared.map(({ name }) => name));
  const common = shared.map(({ name, schemas }): Row => [code(name), schemas.map(describedOf).join(""), "yes"]);
  const variants = variantsOf(schema).map(({ properties = {}, description = "" }, index): [string, string] => {
    const { $ref } = schema.oneOf?.[index] ?? {};
    const own = Object.entries(properties).filter(([name]) => !names.has(name));
    return [[...($ref === undefined ? [] : [link($ref)]), ...own.map(([name, each]) => `${code(name)}: ${describedOf(each)}`)].join("<br>"), escape(description)];
  });
  const isTold = variants.some(([, description]) => description !== "");
  const forms = isTold ? table(["With", "Effect"], variants) : `<ul>\n${variants.map(([fields]) => `<li>${fields}</li>`).join("\n")}\n</ul>`;
  return common.length === 0 ? `<p>One of these forms:</p>\n${forms}` : `${table(["Field", "Value", "Required"], common)}\n<p>And one of these forms:</p>\n${forms}`;
}

export function shapeOf(schema: Schema): string {
  if (schema.oneOf) return choices(schema);
  if (schema.items?.properties) return `<p>An array of objects.</p>\n${table(["Field", "Value", "Always there"], rowsOf(schema.items))}`;
  const rows = rowsOf(schema);
  if (rows.length > 0) return table(["Field", "Value", "Always there"], rows);
  return `<p>${schema.type === "object" ? "An empty object." : `${describedOf(schema)}.`.replace(/^[a-z]/, (letter) => letter.toUpperCase())}</p>`;
}

export function parametersOf(schema: Schema): string {
  if (schema.oneOf) return choices(schema);
  const rows = rowsOf(schema);
  return rows.length === 0 ? "<p>None.</p>" : table(["Field", "Value", "Required"], rows);
}

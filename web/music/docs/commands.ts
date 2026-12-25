import manual from "../../../crates/control/schema/music-v2.json" with { type: "json" };
import type { ExportFormat } from "../src/exports.ts";
import { PAGE_MANUAL, PAGE_REASONS } from "../src/page-manual.ts";

export type Schema = {
  readonly $ref?: string;
  readonly type?: string | readonly string[];
  readonly description?: string;
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly required?: readonly string[];
  readonly items?: Schema;
  readonly oneOf?: readonly Schema[];
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly multipleOf?: number;
  readonly maxLength?: number;
  readonly maxItems?: number;
  readonly pattern?: string;
  readonly default?: unknown;
};

export type Command = {
  readonly name: string;
  readonly help: string;
  readonly params: Schema;
  readonly result: Schema;
  readonly example: Readonly<Record<string, unknown>>;
  readonly reasons: readonly string[];
  readonly events: readonly string[];
};

export const VERSION = manual.version;
export const SHAPES: Readonly<Record<string, Schema>> = manual.shapes;
export const EVENTS: readonly { readonly name: string; readonly help: string; readonly params: Schema }[] = manual.events;
export const ERRORS = manual.errors;
export const REASONS = manual.reasons;
export const ALL_REASONS = [...REASONS, ...PAGE_REASONS];
export const EXPORTS: readonly { readonly name: string; readonly extension: string; readonly help: string; readonly options: Schema }[] = manual.exports;

export const WRITTEN_FILES = new Intl.ListFormat("en", { type: "disjunction" }).format([...EXPORTS.map(({ name }) => name), "ZIP"]);

export const followed = (schema: Schema): Schema => (schema.$ref === undefined ? schema : followed(SHAPES[schema.$ref] ?? {}));

type Shapes = Readonly<Record<string, object>>;

export function whole(value: unknown, shapes: Shapes): unknown {
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map((each) => whole(each, shapes));
  const { $ref } = value as Schema;
  return $ref === undefined ? Object.fromEntries(Object.entries(value).map(([name, each]) => [name, whole(each, shapes)])) : whole(shapes[$ref], shapes);
}

export const formatsOf = ({ exports, shapes }: { readonly exports: readonly object[]; readonly shapes: Shapes }): readonly ExportFormat[] => whole(exports, shapes) as readonly ExportFormat[];

export const ENGINE_COMMANDS: readonly Command[] = (manual.methods as readonly Command[]).map((each) => ({ ...each, params: followed(each.params) }));
export const PAGE_COMMANDS: readonly Command[] = Object.entries(PAGE_MANUAL).map(([name, each]) => ({ name, ...each }));
export const COMMANDS: readonly Command[] = [...ENGINE_COMMANDS, ...PAGE_COMMANDS];

export const groupOf = ({ name }: Command): string => (name.includes(".") ? name.slice(0, name.indexOf(".")) : "manual");

export function variantsOf({ oneOf, ...schema }: Schema): readonly Schema[] {
  return oneOf?.map(followed) ?? [schema];
}

export function fieldsOf(schema: Schema): { readonly name: string; readonly isRequired: boolean; readonly schemas: readonly Schema[] }[] {
  const variants = variantsOf(schema);
  const names = [...new Set(variants.flatMap(({ properties = {} }) => Object.keys(properties)))];
  const fields = names.map((name) => ({
    name,
    isRequired: variants.every(({ required = [] }) => required.includes(name)),
    schemas: [...new Map(variants.flatMap(({ properties = {} }) => (properties[name] ? [[JSON.stringify(properties[name]), properties[name]] as const] : []))).values()],
  }));
  return fields.sort((a, b) => Number(b.isRequired) - Number(a.isRequired));
}

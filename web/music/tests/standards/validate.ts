import jsonSchema from "./json-schema.json" with { type: "json" };
import openrpc from "./openrpc-1.3.2.json" with { type: "json" };

type Schema = boolean | { readonly [name: string]: unknown };
type Group = Readonly<Record<string, Schema>>;

const KNOWN: ReadonlyMap<string, Schema> = new Map([["https://meta.json-schema.tools", jsonSchema as Schema], ["https://meta.open-rpc.org", openrpc as Schema]]);
export const OPENRPC = openrpc as Schema;

function pointed(root: Schema, reference: string): [root: Schema, schema: Schema] {
  const [address = "", pointer = ""] = reference.split("#");
  const from = address === "" ? root : KNOWN.get(address.replace(/\/$/, ""));
  if (from === undefined) throw new Error(`no schema ${reference}`);
  let found: unknown = from;
  for (const name of pointer.split("/").slice(1)) found = (found as Record<string, unknown>)[name];
  if (found === undefined) throw new Error(`no schema ${reference}`);
  return [from, found as Schema];
}

function kindOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return Number.isInteger(value) ? "integer" : typeof value;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function faultsOfObject(value: Readonly<Record<string, unknown>>, schema: Exclude<Schema, boolean>, root: Schema, at: string): string[] {
  const { properties = {}, patternProperties = {}, additionalProperties = true, required = [] } = schema as {
    properties?: Group; patternProperties?: Group; additionalProperties?: Schema; required?: readonly string[];
  };
  const missing = required.filter((name) => !Object.hasOwn(value, name)).map((name) => `${at} has no ${name}`);
  const wrong = Object.entries(value).flatMap(([name, each]) => {
    const own = Object.hasOwn(properties, name) ? [properties[name] as Schema] : [];
    const matched = Object.entries(patternProperties).flatMap(([pattern, its]) => (new RegExp(pattern).test(name) ? [its] : []));
    const rules = own.length + matched.length === 0 ? [additionalProperties] : [...own, ...matched];
    return rules.flatMap((rule) => faultsOf(each, rule, root, `${at}/${name}`));
  });
  return [...missing, ...wrong];
}

function faultsOfChoices(value: unknown, { oneOf, anyOf }: { oneOf?: readonly Schema[]; anyOf?: readonly Schema[] }, root: Schema, at: string): string[] {
  const fitting = (schemas: readonly Schema[]): number => schemas.filter((each) => faultsOf(value, each, root, at).length === 0).length;
  return [...(oneOf && fitting(oneOf) !== 1 ? [`${at} fits ${fitting(oneOf)} of oneOf`] : []), ...(anyOf && fitting(anyOf) === 0 ? [`${at} fits none of anyOf`] : [])];
}

function faultsOfValue(value: unknown, schema: Readonly<Record<string, unknown>>, at: string): string[] {
  const kind = kindOf(value);
  const types = schema["type"] === undefined ? [kind] : [schema["type"]].flat();
  const checks: [boolean, string][] = [
    [types.includes(kind) || (kind === "integer" && types.includes("number")), `is ${kind}, not ${types.join(" or ")}`],
    [!("const" in schema) || same(value, schema["const"]), "is not the constant"],
    [!Array.isArray(schema["enum"]) || schema["enum"].some((each) => same(each, value)), "is not one of the values"],
    [typeof value !== "number" || (value >= Number(schema["minimum"] ?? -Infinity) && value <= Number(schema["maximum"] ?? Infinity)), "is out of range"],
    [typeof value !== "string" || (value.length >= Number(schema["minLength"] ?? 0) && value.length <= Number(schema["maxLength"] ?? Infinity)), "has a wrong length"],
    [typeof value !== "string" || new RegExp(String(schema["pattern"] ?? "")).test(value), "does not match"],
    [!Array.isArray(value) || (value.length >= Number(schema["minItems"] ?? 0) && value.length <= Number(schema["maxItems"] ?? Infinity)), "has a wrong number of items"],
    [!Array.isArray(value) || schema["uniqueItems"] !== true || new Set(value.map((each) => JSON.stringify(each))).size === value.length, "repeats an item"],
  ];
  return checks.flatMap(([holds, fault]) => (holds ? [] : [`${at} ${fault}`]));
}

export function faultsOf(value: unknown, schema: Schema, root: Schema = schema, at = ""): string[] {
  if (typeof schema === "boolean") return schema ? [] : [`${at} is not allowed`];
  if (typeof schema["$ref"] === "string") {
    const [from, found] = pointed(root, schema["$ref"]);
    return faultsOf(value, found, from, at);
  }
  const faults = [...faultsOfValue(value, schema, at), ...faultsOfChoices(value, schema, root, at)];
  if (kindOf(value) === "object") faults.push(...faultsOfObject(value as Record<string, unknown>, schema, root, at));
  const { items } = schema;
  if (Array.isArray(value) && typeof items === "object" && items !== null) faults.push(...value.flatMap((each, index) => faultsOf(each, items as Schema, root, `${at}/${index}`)));
  return faults;
}

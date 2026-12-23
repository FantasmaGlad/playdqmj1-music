import music from "../../../../crates/control/schema/music-v1.json" with { type: "json" };

type Shape = {
  readonly $ref?: string;
  readonly oneOf?: readonly Shape[];
  readonly const?: unknown;
  readonly enum?: readonly unknown[];
  readonly type?: string | readonly string[];
  readonly minimum?: number;
  readonly maximum?: number;
  readonly maxLength?: number;
  readonly items?: Shape;
  readonly maxItems?: number;
  readonly properties?: Readonly<Record<string, Shape>>;
  readonly required?: readonly string[];
};
type Contract = { readonly shapes: Readonly<Record<string, Shape>>; readonly methods: readonly { readonly name: string; readonly params: Shape; readonly result: Shape }[] };
export type Fault = { readonly kind: "shape" | "range"; readonly message: string };

const CONTRACT = music as unknown as Contract;
const METHODS = new Map(CONTRACT.methods.map((method) => [method.name, method]));
export const METHOD_NAMES: readonly string[] = [...METHODS.keys()];

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return Number.isInteger(value) ? "integer" : typeof value;
}

function faultOfObject(value: Readonly<Record<string, unknown>>, { properties = {}, required = [] }: Shape, at: string): Fault | null {
  for (const name of required) if (!Object.hasOwn(value, name)) return { kind: "shape", message: `${at} has no ${name}` };
  for (const [name, each] of Object.entries(value)) {
    const shape = Object.hasOwn(properties, name) ? properties[name] : undefined;
    const fault = shape ? faultOf(each, shape, `${at}.${name}`) : { kind: "shape" as const, message: `${at} has an unknown ${name}` };
    if (fault) return fault;
  }
  return null;
}

function faultOf(value: unknown, shape: Shape, at: string): Fault | null {
  if (shape.$ref !== undefined) return faultOf(value, CONTRACT.shapes[shape.$ref] ?? {}, at);
  if (shape.oneOf) {
    const faults = shape.oneOf.map((each) => faultOf(value, each, at));
    return faults.includes(null) ? null : (faults.find((fault) => fault?.kind === "range") ?? faults[0] ?? null);
  }
  if ("const" in shape && value !== shape.const) return { kind: "shape", message: `${at} is not ${String(shape.const)}` };
  const types = shape.type === undefined ? [] : [shape.type].flat();
  const type = typeOf(value);
  if (types.length > 0 && !types.includes(type) && !(type === "integer" && types.includes("number"))) return { kind: "shape", message: `${at} is ${type}, not ${types.join(" or ")}` };
  if (shape.enum && !shape.enum.includes(value)) return { kind: type === "integer" ? "range" : "shape", message: `${at} is ${String(value)}` };
  if (typeof value === "number" && (value < (shape.minimum ?? -Infinity) || value > (shape.maximum ?? Infinity))) return { kind: "range", message: `${at} is ${value}` };
  if (typeof value === "string" && value.length > (shape.maxLength ?? Infinity)) return { kind: "range", message: `${at} is too long` };
  if (Array.isArray(value)) {
    if (value.length > (shape.maxItems ?? Infinity)) return { kind: "range", message: `${at} has too many items` };
    for (const [index, each] of value.entries()) {
      const fault = shape.items ? faultOf(each, shape.items, `${at}[${index}]`) : null;
      if (fault) return fault;
    }
  }
  return type === "object" ? faultOfObject(value as Record<string, unknown>, shape, at) : null;
}

export const faultOfParams = (method: string, params: unknown): Fault | null => faultOf(params, METHODS.get(method)?.params ?? {}, "params");
export const faultOfResult = (method: string, result: unknown): Fault | null => faultOf(result, METHODS.get(method)?.result ?? {}, "result");

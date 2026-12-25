import type { Rule } from "./view/rule.ts";
import { accepts, outOfRange } from "./view/rule.ts";

export type OptionValue = string | number | boolean;
export type Options = Readonly<Record<string, OptionValue>>;
export type OptionRule = Extract<Rule, { type: string }> & { readonly default?: OptionValue };
export type Family = "sound" | "score" | "console";
export type Preset = { readonly id: "best" | "balanced" | "light"; readonly options: Options };
export type ExportFormat = {
  readonly format: string;
  readonly family: Family;
  readonly name: string;
  readonly options: { readonly properties: Readonly<Record<string, OptionRule | { readonly const: string }>> };
  readonly presets: readonly Preset[];
};
export type ExportChoice = { readonly export_format: string; readonly export_options: Options };

export const PLAYED = "quality";

export const rulesOf = ({ options: { properties } }: ExportFormat): (readonly [name: string, rule: OptionRule])[] =>
  Object.entries(properties).flatMap(([name, rule]) => ("const" in rule ? [] : [[name, rule] as const]));

export const ruleOf = (format: ExportFormat, name: string): OptionRule | undefined => rulesOf(format).find(([each]) => each === name)?.[1];

const admits = (format: ExportFormat, formats: readonly ExportFormat[] = []) => ([name, value]: readonly [string, unknown]): boolean => {
  const rule = ruleOf(format, name);
  if (rule === undefined) return formats.some((other) => other !== format && admits(other)([name, value]));
  return accepts(rule, value);
};

export const admitted = (format: ExportFormat, options: object, formats: readonly ExportFormat[] = []): Options =>
  Object.fromEntries(Object.entries(options).filter(admits(format, formats)));

export const isOptional = (rule: OptionRule): boolean => rule.default === undefined && "maxLength" in rule;

export function resolved(format: ExportFormat, chosen: Options, heard: OptionValue): Options {
  return Object.fromEntries(rulesOf(format).flatMap(([name, rule]) => {
    const value = chosen[name] ?? rule.default ?? (name === PLAYED ? heard : "");
    return value === "" && isOptional(rule) ? [] : [[name, value]];
  }));
}

export function refusedValues(format: ExportFormat, name: string, formats: readonly ExportFormat[]): readonly OptionValue[] {
  const valuesOf = (each: ExportFormat): readonly OptionValue[] => {
    const rule = ruleOf(each, name);
    return rule && "enum" in rule ? rule.enum : [];
  };
  const own = new Set(valuesOf(format));
  if (own.size === 0) return [];
  return [...new Set(formats.flatMap(valuesOf))].filter((value) => !own.has(value));
}

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null && !Array.isArray(value);

export function checkedChoice(params: Readonly<Record<string, unknown>>, before: ExportChoice, formats: readonly ExportFormat[]): Partial<ExportChoice> {
  const { export_format: name = before.export_format, export_options: given } = params;
  if (params["export_format"] === undefined && given === undefined) return {};
  const format = formats.find((each) => each.format === name);
  if (!format) throw outOfRange("export_format");
  const options = given === undefined ? admitted(format, before.export_options, formats) : given;
  if (!isObject(options) || !Object.entries(options).every(admits(format, formats))) throw outOfRange("export_options");
  return { export_format: format.format, export_options: { ...options } };
}

export function keptChoice(json: string | null, formats: readonly ExportFormat[]): Partial<ExportChoice> {
  let kept: unknown;
  try {
    kept = JSON.parse(json ?? "null");
  } catch (error) {
    console.warn(error);
  }
  if (!isObject(kept)) return {};
  const { export_format: name, export_options: options } = kept as Partial<ExportChoice>;
  const format = formats.find((each) => each.format === name);
  return format ? { export_format: format.format, export_options: admitted(format, options ?? {}, formats) } : {};
}

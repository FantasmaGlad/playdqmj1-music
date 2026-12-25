import { RequestError } from "../engine/contract.ts";

export type Rule =
  | { readonly type: "boolean" }
  | { readonly type: "string"; readonly enum: readonly string[] }
  | { readonly type: "number" | "integer"; readonly minimum: number; readonly maximum: number }
  | { readonly type: readonly ["integer", "null"]; readonly minimum: number }
  | { readonly type: "string"; readonly maxLength: number }
  | { readonly type: "integer"; readonly enum: readonly number[] }
  | { readonly type: "array"; readonly items: { readonly type: "integer" }; readonly maxItems: number };

export const outOfRange = (name: string): RequestError => new RequestError(-32602, `${name} is out of range`, "out_of_range");

export function accepts(rule: Rule, value: unknown): boolean {
  if (rule.type === "boolean") return typeof value === "boolean";
  if ("enum" in rule) return (rule.enum as readonly unknown[]).includes(value);
  if (rule.type === "string") return typeof value === "string" && value.length <= rule.maxLength && !/\p{Cc}/u.test(value);
  if (rule.type === "array") return Array.isArray(value) && value.length <= rule.maxItems && value.every(Number.isSafeInteger);
  if (typeof rule.type !== "string") return value === null || (Number.isSafeInteger(value) && (value as number) >= rule.minimum);
  const { type, minimum, maximum } = rule as { type: string; minimum: number; maximum: number };
  if (typeof value !== "number" || !Number.isFinite(value) || (type === "integer" && !Number.isInteger(value))) return false;
  return value >= minimum && value <= maximum;
}

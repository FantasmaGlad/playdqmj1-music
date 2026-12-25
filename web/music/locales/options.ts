import type { OptionValue } from "../src/exports.ts";
import type { Text } from "./text.ts";
import { fill } from "./text.ts";

export const optionName = ({ export: { options } }: Text, name: string): string => options[name]?.name ?? name;

export function valueText({ export: { options }, language }: Text, name: string, value: OptionValue): string {
  const { unit = "{value}", values = {} } = options[name] ?? {};
  const shown = typeof value === "number" ? new Intl.NumberFormat(language).format(value) : String(value);
  return values[String(value)] ?? fill(unit, { value: shown });
}

const UNITS = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;

export function sizeText({ language }: Text, bytes: number): string {
  const rank = Math.min(UNITS.length - 1, Math.floor(Math.log10(Math.max(1, bytes)) / 3));
  return new Intl.NumberFormat(language, { style: "unit", unit: UNITS[rank], maximumFractionDigits: 1 }).format(bytes / 1_000 ** rank);
}

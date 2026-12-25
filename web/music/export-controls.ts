import { escape } from "../shared/escape.ts";
import { optionName, valueText } from "./locales/options.ts";
import type { Text } from "./locales/text.ts";
import { fill } from "./locales/text.ts";
import { optionField } from "./src/export-fields.ts";
import type { ExportFormat, OptionRule, OptionValue } from "./src/exports.ts";
import { refusedValues, rulesOf } from "./src/exports.ts";

type Value = { readonly value: OptionValue; readonly label: string; readonly isRefused?: boolean };
type Choice = { readonly id: string; readonly field: string; readonly label: string; readonly values: readonly Value[]; readonly reason?: string };

function choice({ id, field, label, values, reason = "" }: Choice): string {
  const refusal = reason && ` aria-describedby="${id}-refused"`;
  const items = values.map(({ value, label: name, isRefused = false }) =>
    `<label class="value"><input type="radio" name="${id}" value="${escape(String(value))}" data-field="${field}"${isRefused ? ` disabled${refusal}` : ""}><span>${escape(name)}</span></label>`);
  return `<div id="${id}" class="labelled" role="radiogroup" aria-labelledby="${id}-name"${refusal}><span id="${id}-name">${escape(label)}</span>
<div class="values">${items.join("")}${reason && `<p id="${id}-refused" class="reason">${escape(reason)}</p>`}</div></div>`;
}

const largestFirst = (a: OptionValue, b: OptionValue): number => (typeof a === "number" && typeof b === "number" ? b - a : 0);

function option(text: Text, format: ExportFormat, name: string, rule: OptionRule, formats: readonly ExportFormat[]): string {
  const [id, field, label] = [`export-${format.format}-${name}`, optionField(name), optionName(text, name)];
  const named = `id="${id}" data-field="${field}" aria-label="${escape(label)}"`;
  if (rule.type === "boolean") return `<label class="value"><input type="checkbox" ${named}><span>${escape(label)}</span></label>`;
  if ("enum" in rule) {
    const refused = refusedValues(format, name, formats).toSorted(largestFirst);
    const shown = (value: OptionValue): string => valueText(text, name, value);
    const values = [...rule.enum, ...refused].sort(largestFirst).map((value) => ({ value, label: shown(value), isRefused: refused.includes(value) }));
    const reason = refused.length === 0 ? "" : fill(text.export.refused, { format: format.name, values: refused.map(shown).join(text.comma) });
    return choice({ id, field, label, values, reason });
  }
  const bounds = "maxLength" in rule ? `type="text" maxlength="${rule.maxLength}"` : "maximum" in rule ? `type="number" min="${rule.minimum}" max="${rule.maximum}" step="${rule.type === "integer" ? 1 : "any"}"` : "";
  if (bounds === "") throw new Error(`${name} has a kind that no field shows`);
  return `<label class="labelled" for="${id}"><span>${escape(label)}</span><input ${named} class="boxed" autocomplete="off" ${bounds}></label>`;
}

function settings(text: Text, format: ExportFormat, formats: readonly ExportFormat[]): string {
  const presets = format.presets.map(({ id }) => ({ value: id, label: text.export.presets[id] }));
  const preset = presets.length === 0 ? "" : choice({ id: `export-${format.format}-preset`, field: "export_preset", label: text.export.preset, values: presets });
  return `<div class="settings" data-format="${format.format}" hidden>
${[preset, ...rulesOf(format).map(([name, rule]) => option(text, format, name, rule, formats))].join("\n")}
</div>`;
}

export function exportControls(text: Text, formats: readonly ExportFormat[]): string {
  const families = [...Map.groupBy(formats, ({ family }) => family)];
  const family = choice({ id: "export-family", field: "export_family", label: text.export.family, values: families.map(([value]) => ({ value, label: text.export.families[value] })) });
  const formatsOf = families.map(([name, each]) =>
    `<div data-family="${name}" hidden>${choice({ id: `export-format-${name}`, field: "export_format", label: text.export.format, values: each.map(({ format, name: label }) => ({ value: format, label })) })}</div>`);
  return [...(families.length > 1 ? [family] : []), ...formatsOf, ...formats.map((each) => settings(text, each, formats))].join("\n");
}

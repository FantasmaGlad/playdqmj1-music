import type { Context } from "./actions.ts";
import { setView } from "./actions.ts";
import type { Options, OptionValue } from "./exports.ts";
import { admitted, ruleOf } from "./exports.ts";
import type { Field } from "./fields.ts";
import { fill } from "../locales/text.ts";
import { optionName, valueText } from "../locales/options.ts";

const OPTION = "option.";
export const optionField = (name: string): string => `${OPTION}${name}`;

async function chooseFormat(context: Context, name: string): Promise<void> {
  const { model, text } = context;
  const [before, chosen] = [model.exportOptions, model.view.export_options];
  await setView(context, { export_format: name });
  const [format, after] = [model.exportFormat, model.exportOptions];
  const kept = admitted(format, chosen);
  const changed = Object.keys(chosen).filter((option) => !Object.hasOwn(kept, option) && ruleOf(format, option));
  if (changed.length === 0) return;
  const shown = (options: Options, option: string): string => valueText(text, option, options[option] ?? "");
  context.say(changed.map((option) => fill(text.export.changed, { format: format.name, value: shown(before, option), name: optionName(text, option), chosen: shown(after, option) })).join(" "));
}

const CHOICES: Readonly<Record<string, Field>> = {
  export_family: {
    read: ({ exportFormat }) => exportFormat.family,
    write: async (context, value) => {
      const first = context.model.formats.find(({ family }) => family === value);
      if (first) await chooseFormat(context, first.format);
    },
  },
  export_format: { read: ({ view }) => view.export_format, write: (context, value) => chooseFormat(context, String(value)) },
  export_preset: {
    read: ({ exportFormat, exportOptions }) =>
      exportFormat.presets.find(({ options }) => Object.entries(options).every(([name, value]) => exportOptions[name] === value))?.id ?? "",
    write: async (context, value) => {
      const { exportFormat, view } = context.model;
      const preset = exportFormat.presets.find(({ id }) => id === value);
      if (preset) await setView(context, { export_options: { ...view.export_options, ...preset.options } });
    },
  },
};

const option = (name: string): Field => ({
  read: ({ exportOptions }) => exportOptions[name] ?? "",
  write: (context, value) => {
    const { exportFormat, view } = context.model;
    const type = ruleOf(exportFormat, name)?.type;
    const typed: OptionValue = type === "integer" || type === "number" ? Number(value) : value;
    return setView(context, { export_options: { ...view.export_options, [name]: typed } });
  },
});

export const exportField = (name: string): Field | undefined => (name.startsWith(OPTION) ? option(name.slice(OPTION.length)) : CHOICES[name]);

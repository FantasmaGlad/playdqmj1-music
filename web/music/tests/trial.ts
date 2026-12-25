import { formatsOf } from "../docs/commands.ts";
import type { Text } from "../locales/text.ts";
import { TRIAL } from "./engine/trial.ts";

const NAMES: Text["export"]["options"] = {
  bitrate: { name: "Bitrate" },
  bitrate_mode: { name: "Mode", values: { constant: "Constant", variable: "Variable" } },
  gain: { name: "Gain" },
  author: { name: "Author" },
};

export const TRIAL_FORMATS = formatsOf(TRIAL);
export const trialText = (text: Text): Text => ({ ...text, export: { ...text.export, options: { ...text.export.options, ...NAMES } } });

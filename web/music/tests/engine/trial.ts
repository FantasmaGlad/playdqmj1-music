import { whole } from "../../docs/commands.ts";
import type { Contract } from "./contract.ts";
import { CONTRACT } from "./contract.ts";
import { Studio as FakeStudio } from "./studio.ts";

export { default } from "./studio.ts";

const shapes = {
  ...CONTRACT.shapes,
  ExportOptions: { oneOf: [...(CONTRACT.shapes["ExportOptions"]?.oneOf ?? []), { $ref: "TrialOptions" }] },
  TrialOptions: {
    type: "object",
    properties: {
      format: { const: "trial" },
      sample_rate: { type: "integer", enum: [48_000], default: 48_000 },
      quality: { $ref: "Quality" },
      bitrate: { type: "integer", minimum: 32, maximum: 320, default: 320 },
      bitrate_mode: { type: "string", enum: ["constant", "variable"], default: "constant" },
      gain: { type: "number", minimum: -12, maximum: 12, default: 0 },
      author: { type: "string", maxLength: 64, default: "" },
      per_track: { $ref: "PerTrack" },
    },
    required: ["format"],
    additionalProperties: false,
  },
};
const presets = [
  { id: "best", options: { bitrate: 320, bitrate_mode: "constant" } },
  { id: "balanced", options: { bitrate: 190, bitrate_mode: "variable" } },
  { id: "light", options: { bitrate: 128, bitrate_mode: "constant" } },
];
const trial = { format: "trial", family: "score", name: "Trial", extension: "trial", mime: "application/x-trial", help: "A format of the tests.", options: { $ref: "TrialOptions" }, presets };

export const TRIAL = whole({ shapes, methods: CONTRACT.methods, exports: [...CONTRACT.exports, trial] }, shapes) as Contract;

export class Studio extends FakeStudio {
  constructor() {
    super(TRIAL);
  }
}

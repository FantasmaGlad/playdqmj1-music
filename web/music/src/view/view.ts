import { KEYS, MAX_VELOCITY, RequestError } from "../engine/contract.ts";
import type { SettingName } from "../engine/settings.ts";
import { SETTING_NAMES } from "../engine/settings.ts";

export const TOOLS = ["select", "draw", "erase"] as const;
export const MENUS = ["none", "project", "sound", "keyboard", "more", "track"] as const;
export const DIALOGS = ["none", "new", "export", "help", "replace", "delete"] as const;
export type Tool = (typeof TOOLS)[number];
export type Menu = (typeof MENUS)[number];
export type Dialog = (typeof DIALOGS)[number];

export const MAX_STEP = 1 << 20;
export const MAX_SELECTION = 65_536;

export type View = {
  track: number | null;
  tool: Tool;
  grid: number;
  beats: number;
  left: number;
  top: number;
  step_width: number;
  key_height: number;
  follow: boolean;
  write: boolean;
  velocity: number;
  octave: number;
  setting: SettingName;
  setting_value: number;
  cursor_at: number;
  cursor_key: number;
  selection: readonly number[];
  songs: boolean;
  settings: boolean;
  tracks_height: number;
  songs_kind: "music" | "effect" | "all";
  songs_search: string;
  notice: boolean;
  kept: boolean;
  dialog: Dialog;
  menu: Menu;
  renaming: number | null;
  new_bank: number | null;
  export_rate: number;
  export_loops: number;
  export_fade: number;
};

export const FIRST_VIEW: View = {
  track: null,
  tool: "draw",
  grid: 12,
  beats: 4,
  left: 0,
  top: 84,
  step_width: 1.5,
  key_height: 14,
  follow: true,
  write: false,
  velocity: 100,
  octave: 4,
  setting: "volume",
  setting_value: 100,
  cursor_at: 0,
  cursor_key: 60,
  selection: [],
  songs: true,
  settings: false,
  tracks_height: 0,
  songs_kind: "music",
  songs_search: "",
  notice: false,
  kept: true,
  dialog: "none",
  menu: "none",
  renaming: null,
  new_bank: null,
  export_rate: 32_768,
  export_loops: 2,
  export_fade: 5,
};

type Rule =
  | { readonly type: "boolean" }
  | { readonly type: "string"; readonly enum: readonly string[] }
  | { readonly type: "number" | "integer"; readonly minimum: number; readonly maximum: number }
  | { readonly type: readonly ["integer", "null"]; readonly minimum: number }
  | { readonly type: "string"; readonly maxLength: number }
  | { readonly type: "integer"; readonly enum: readonly number[] }
  | { readonly type: "array"; readonly items: { readonly type: "integer" }; readonly maxItems: number };

export const VIEW_RULES: { readonly [Field in keyof View]: Rule } = {
  track: { type: ["integer", "null"], minimum: 0 },
  tool: { type: "string", enum: TOOLS },
  grid: { type: "integer", minimum: 1, maximum: 768 },
  beats: { type: "integer", minimum: 1, maximum: 16 },
  left: { type: "number", minimum: 0, maximum: MAX_STEP },
  top: { type: "number", minimum: 0, maximum: KEYS },
  step_width: { type: "number", minimum: 0.02, maximum: 24 },
  key_height: { type: "number", minimum: 4, maximum: 40 },
  follow: { type: "boolean" },
  write: { type: "boolean" },
  velocity: { type: "integer", minimum: 1, maximum: MAX_VELOCITY },
  octave: { type: "integer", minimum: -1, maximum: 9 },
  setting: { type: "string", enum: SETTING_NAMES },
  setting_value: { type: "integer", minimum: -32_768, maximum: 65_535 },
  cursor_at: { type: "integer", minimum: 0, maximum: MAX_STEP },
  cursor_key: { type: "integer", minimum: 0, maximum: KEYS - 1 },
  selection: { type: "array", items: { type: "integer" }, maxItems: MAX_SELECTION },
  songs: { type: "boolean" },
  settings: { type: "boolean" },
  tracks_height: { type: "integer", minimum: 0, maximum: 2_000 },
  songs_kind: { type: "string", enum: ["music", "effect", "all"] },
  songs_search: { type: "string", maxLength: 64 },
  notice: { type: "boolean" },
  kept: { type: "boolean" },
  dialog: { type: "string", enum: DIALOGS },
  menu: { type: "string", enum: MENUS },
  renaming: { type: ["integer", "null"], minimum: 0 },
  new_bank: { type: ["integer", "null"], minimum: 0 },
  export_rate: { type: "integer", enum: [32_768, 48_000] },
  export_loops: { type: "integer", minimum: 1, maximum: 20 },
  export_fade: { type: "number", minimum: 0, maximum: 30 },
};

export function clampField(name: "left" | "top" | "step_width" | "key_height" | "octave" | "velocity" | "cursor_at" | "cursor_key", value: number): number {
  const rule = VIEW_RULES[name] as { minimum: number; maximum: number };
  return Math.min(rule.maximum, Math.max(rule.minimum, value));
}

function accepts(rule: Rule, value: unknown): boolean {
  if (rule.type === "boolean") return typeof value === "boolean";
  if ("enum" in rule) return (rule.enum as readonly unknown[]).includes(value);
  if (rule.type === "string") return typeof value === "string" && value.length <= rule.maxLength;
  if (rule.type === "array") return Array.isArray(value) && value.length <= rule.maxItems && value.every(Number.isSafeInteger);
  if (typeof rule.type !== "string") return value === null || (Number.isSafeInteger(value) && (value as number) >= rule.minimum);
  const { type, minimum, maximum } = rule as { type: string; minimum: number; maximum: number };
  if (typeof value !== "number" || !Number.isFinite(value) || (type === "integer" && !Number.isInteger(value))) return false;
  return value >= minimum && value <= maximum;
}

export function checkedView(params: Record<string, unknown>): Partial<View> {
  for (const [name, value] of Object.entries(params)) {
    if (!Object.hasOwn(VIEW_RULES, name)) throw new RequestError(-32602, `${name} is not a field of the view`, "unsupported");
    if (!accepts(VIEW_RULES[name as keyof View], value)) throw new RequestError(-32602, `${name} is out of range`, "out_of_range");
  }
  const view = params as Partial<View>;
  return view.selection ? { ...view, selection: [...view.selection] } : { ...view };
}

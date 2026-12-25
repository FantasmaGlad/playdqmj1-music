import type { ActionName } from "../src/actions.ts";
import type { Family, Preset } from "../src/exports.ts";
import type { Instrument, LossCause, Reason } from "../src/engine/contract.ts";
import type { SettingName } from "../src/engine/settings.ts";
import type { FieldName } from "../src/fields.ts";
import type { KeptSong } from "../src/view/model.ts";

export type Shortcut = { keys: string; text: string };

export type NamedAction = Exclude<ActionName, "open_song" | "select_track">;

type OptionText = { readonly name: string; readonly unit?: string; readonly values?: Readonly<Record<string, string>> };

export type Text = {
  language: string;
  script: string;
  comma: string;
  regions: Record<"project" | "player" | "sound" | "songs" | "tracks" | "split" | "editor" | "tools" | "display" | "setting" | "budget" | "voices", string>;
  actions: Record<NamedAction | "pause" | "change_rom" | "export_cancel", string>;
  fields: Record<FieldName | "time" | "progress", string>;
  options: {
    quality: { classic: string; high: string; ultra: string };
    kind: { music: string; effect: string; all: string };
    grid: Record<"192" | "96" | "48" | "24" | "16" | "12" | "8" | "6" | "4" | "3" | "1", string>;
    instrument: Record<Instrument["kind"], string>;
  };
  notes: readonly string[];
  voices: string;
  instrument: { name: string; range: string };
  settings: Record<SettingName, string>;
  canvas: { overview: string; keys: string; ruler: string; grid: string; velocity: string; setting: string };
  rom: { invite: string; none: string; loaded: string; reading: string; not_kept: string; stored_failed: string; forgotten: string };
  song_stopped: string;
  song: { untitled: string; track: string; details: string; loops: string; none: string; past_end: string };
  budget: { voices: string; lost_new: string; lost_game: string; lost_file: string; size: string; truncated: string; halted: string; fits: string };
  export: {
    title: string; rights: string; running: string; percent: string; done: string; failed: string; estimate: string; most: string; about: string; about_most: string; turn: string; lossy: string; truncated: string; refused: string; changed: string;
    family: string; format: string; preset: string;
    families: Record<Family, string>;
    presets: Record<Preset["id"], string>;
    options: Readonly<Record<string, OptionText>>;
    losses: Record<LossCause, string>;
    console: string;
  };
  replace: { title: string; text: string };
  create: { title: string; text: string; console: string; bank: string };
  remove: { title: string; text: string };
  limits: string;
  range: string;
  kept: Record<KeptSong["state"] | "failed", string>;
  sound_failed: string;
  engine_failed: string;
  errors: Record<Reason | "in_use" | "other", string>;
  cursor: { empty: string; note: string; selected: string };
  exported: string;
  coming: string;
  icons: string;
  licenses: string;
  lame: string;
  keys: Readonly<Record<string, string>>;
  help: { title: string; mouse: string; keyboard: string; kept: string; positions: string; gestures: Shortcut[]; keys: Record<HelpKey, string> };
};

export const HELP_KEYS = [
  "play", "play_here", "undo", "redo", "open", "export", "save", "copy", "cut", "paste", "all", "none", "tool_select", "tool_draw", "tool_erase", "move", "octave",
  "length", "place", "delete", "walk", "start", "zoom_in", "zoom_out", "octave_down", "octave_up", "velocity", "help",
] as const;
export const trackTitle = ({ song }: Text, name: string): string => name.replace(/^Track (?=\d+$)/, fill(song.track, { number: "" }).trimEnd() + " ");

export type HelpKey = (typeof HELP_KEYS)[number];

export const keysText = ({ keys }: Text, combination: string): string =>
  combination.split(/\+(?=.)/).map((name) => (Object.hasOwn(keys, name) ? keys[name] : name)).join("+");

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)(?:\|([^|}]*)\|([^}]*))?\}/g, (_, name: string, one?: string, other = "") => {
    const value = String(values[name] ?? "");
    return one === undefined ? value : value === "1" ? one : other;
  });
}

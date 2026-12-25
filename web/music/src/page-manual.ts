import type { MethodHelp } from "./engine/contract.ts";
import { MAX_STEP, VIEW_RULES } from "./view/view.ts";

const NOTHING = { type: "object", properties: {}, additionalProperties: false } as const;
const NOTE = {
  type: "object",
  properties: { id: { type: "integer" }, at: { type: "integer" }, key: { type: "integer" }, velocity: { type: "integer" }, length: { type: "integer" } },
  required: ["id", "at", "key", "velocity", "length"],
} as const;
const NOTES = { type: "array", items: NOTE } as const;
const EXPORT_CHOICE = {
  export_format: { type: "string", description: "A format that contract lists." },
  export_options: { description: "An object with the options of export.start that the person chose. A format given alone keeps those that it takes, and those of another format, which wait for it." },
} as const;
const VIEW = { type: "object", properties: { ...VIEW_RULES, ...EXPORT_CHOICE }, additionalProperties: false } as const;
const ROM = {
  type: "object",
  properties: { loaded: { type: "boolean" }, region: { type: ["string", "null"] }, game_code: { type: ["string", "null"] }, songs: { type: "integer" }, unreadable_songs: { type: "integer" } },
  required: ["loaded", "region", "game_code", "songs", "unreadable_songs"],
} as const;
const SAVED = { type: "object", properties: { name: { type: "string" }, bytes: { type: "integer" } }, required: ["name", "bytes"] } as const;
const KEPT = {
  type: "object",
  properties: { id: { type: "string" }, title: { type: "string" }, state: { type: "string", enum: ["ready", "no_rom", "other_version", "unreadable"] } },
  required: ["id", "title", "state"],
} as const;
const KEPT_ID = { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false } as const;
const ID = "4d3c1f0e-8a52-4c1b-9f6e-0b7a2d5c9e31";
const kinds = (...names: string[]) => ({ type: "object", properties: { kind: { type: "string", enum: names } }, required: ["kind"], additionalProperties: false }) as const;

export const PAGE_REASONS = [{ reason: "in_use", help: "The kept song is open in this tab or in another one." }] as const;

export const PLACED_BY_THE_ENGINE: readonly string[] = ["clipboard.paste", "project.open"];

export type Manual = Omit<MethodHelp, "name" | "params"> & {
  readonly params: { readonly type: string; readonly properties: object; readonly required?: readonly string[]; readonly additionalProperties?: boolean };
  readonly example: Record<string, unknown>;
};

export const PAGE_MANUAL = {
  "view.get": {
    help: "Tell what the page shows: the track, the tool, the scroll, the selection.",
    params: NOTHING, result: VIEW, example: {}, reasons: [], events: [],
  },
  "view.set": {
    help: "Change what the page shows. A field left out keeps its value.",
    params: VIEW, result: VIEW, example: { tool: "select", left: 0 }, reasons: ["out_of_range"], events: [],
  },
  "clipboard.copy": {
    help: "Copy the selected notes.",
    params: NOTHING, result: NOTES, example: {}, reasons: [], events: [],
  },
  "clipboard.paste": {
    help: "Add the copied notes to the track that the page shows, the first one at the given step or at the cursor.",
    params: { type: "object", properties: { at: { type: "integer", minimum: 0, maximum: MAX_STEP } }, additionalProperties: false },
    result: NOTES, example: { at: 192 }, reasons: ["out_of_range"], events: ["song.changed"],
  },
  "rom.load": {
    help: "Open a ROM. It is kept in this browser and never sent.",
    params: { type: "object", properties: { file: { description: "A File, a Blob or an ArrayBuffer" } }, required: ["file"], additionalProperties: false },
    result: ROM, example: { file: new Blob(["the bytes of a ROM"]) }, reasons: ["out_of_range", "invalid_file", "busy"], events: [],
  },
  "rom.forget": {
    help: "Remove the copy of the ROM kept in this browser. The open ROM stays until the page closes.",
    params: NOTHING, result: NOTHING, example: {}, reasons: [], events: [],
  },
  "project.list": {
    help: "List the songs kept in this browser that no tab shows and no file holds.",
    params: NOTHING, result: { type: "array", items: KEPT }, example: {}, reasons: [], events: [],
  },
  "project.open": {
    help: "Open a kept song in this tab. A song with changes that it replaces is kept, and its export is dropped.",
    params: KEPT_ID, result: NOTHING, example: { id: ID }, reasons: ["no_rom", "unknown_song", "out_of_range", "invalid_file", "other_version", "in_use"], events: ["export.changed", "song.changed", "transport.changed"],
  },
  "project.save": {
    help: "Download a kept song as a file, readable or not.",
    params: KEPT_ID, result: SAVED, example: { id: ID }, reasons: ["unknown_song", "out_of_range"], events: [],
  },
  "project.delete": {
    help: "Delete a kept song for good.",
    params: KEPT_ID, result: NOTHING, example: { id: ID }, reasons: ["out_of_range", "in_use"], events: [],
  },
  "file.choose": {
    help: "Show the file chooser of the browser. It answers to the action of a person only: a program calls rom.load or song.open.",
    params: kinds("rom", "project"), result: NOTHING, example: { kind: "rom" }, reasons: ["out_of_range"], events: [],
  },
  "file.save": {
    help: "Download the project or the last export as a file. Without an export, the name is empty and nothing is downloaded.",
    params: kinds("project", "export"), result: SAVED, example: { kind: "project" }, reasons: ["out_of_range"], events: [],
  },
  "export.take": {
    help: "Give the bytes of the last finished export, or null.",
    params: NOTHING, result: { description: "A Blob, or null" }, example: {}, reasons: [], events: [],
  },
} as const satisfies Readonly<Record<string, Manual>>;

export type PageMethodName = keyof typeof PAGE_MANUAL;

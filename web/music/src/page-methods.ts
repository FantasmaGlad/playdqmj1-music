import type { PageMethod, PageMethods } from "./api.ts";
import type { Autosave } from "./autosave.ts";
import type { NewNote, Note } from "./engine/contract.ts";
import { RequestError } from "./engine/contract.ts";
import type { Session } from "./engine/session.ts";
import type { Files } from "./files.ts";
import type { RomLoader } from "./rom/loader.ts";
import type { Model } from "./view/model.ts";
import type { View } from "./view/view.ts";
import { checkedView, MAX_STEP, VIEW_RULES } from "./view/view.ts";

const NOTHING = { type: "object", properties: {}, additionalProperties: false };
const NOTE = {
  type: "object",
  properties: { id: { type: "integer" }, at: { type: "integer" }, key: { type: "integer" }, velocity: { type: "integer" }, length: { type: "integer" } },
};
const NOTES = { type: "array", items: NOTE };
const VIEW = { type: "object", properties: VIEW_RULES, additionalProperties: false };
const ROM = { type: "object", properties: { loaded: { type: "boolean" }, region: {}, game_code: {}, songs: { type: "integer" }, unreadable_songs: { type: "integer" } } };
const SAVED = { type: "object", properties: { name: { type: "string" }, bytes: { type: "integer" } } };
const KEPT = { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, state: { enum: ["ready", "no_rom", "unreadable"] } } };
const KEPT_ID = { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false };
const CHOICE = { type: "object", properties: { kind: { enum: ["rom", "project"] } }, required: ["kind"], additionalProperties: false };

const invalid = (message: string): RequestError => new RequestError(-32602, message, "out_of_range");

type Projects = Pick<Autosave, "refresh" | "open" | "file" | "remove">;
export type PageParts = { model: Model; session: Session; files: Files; roms: RomLoader; projects: Projects };

const viewOf = ({ view }: Model): View => ({ ...view, selection: [...view.selection] });

const viewMethods = (model: Model): PageMethods => ({
  "view.get": {
    help: "What the page shows: the track, the tool, the scroll, the selection.",
    params: NOTHING,
    result: VIEW,
    example: {},
    run: () => viewOf(model),
  },
  "view.set": {
    help: "Change what the page shows. A field left out keeps its value.",
    params: VIEW,
    result: VIEW,
    example: { tool: "select", left: 0 },
    run: (params) => {
      model.setView(checkedView(params));
      return viewOf(model);
    },
  },
});

const clipboardMethods = (model: Model, session: Session): PageMethods => ({
  "clipboard.copy": {
    help: "Copy the selected notes.",
    params: NOTHING,
    result: NOTES,
    example: {},
    run: (): readonly Note[] => {
      const notes = model.selectedNotes();
      if (notes.length > 0) model.clipboard = notes;
      return structuredClone(notes);
    },
  },
  "clipboard.paste": {
    help: "Add the copied notes to the track that the page shows, the first one at the given step or at the cursor.",
    params: { type: "object", properties: { at: { type: "integer", minimum: 0, maximum: MAX_STEP } }, additionalProperties: false },
    result: NOTES,
    example: { at: 192 },
    run: ({ at = model.view.cursor_at }): Note[] => {
      if (!Number.isSafeInteger(at) || (at as number) < 0 || (at as number) > MAX_STEP) throw invalid("at is out of range");
      const { track, clipboard } = model;
      const start = Math.min(...clipboard.map((note) => note.at));
      if (!track || clipboard.length === 0) return [];
      const notes: NewNote[] = clipboard.map(({ at: from, key, velocity, length }) => ({ at: from - start + (at as number), key, velocity, length }));
      const added = session.request<Note[]>({ method: "note.add", params: { track: track.id, notes } });
      model.setView({ selection: added.map(({ id }) => id) });
      return added;
    },
  },
});

const romMethods = (roms: RomLoader): PageMethods => ({
  "rom.load": {
    help: "Open a ROM from a File, a Blob or an ArrayBuffer. It is kept in this browser and never sent.",
    params: { type: "object", properties: { file: { description: "A File, a Blob or an ArrayBuffer" } }, required: ["file"], additionalProperties: false },
    result: ROM,
    example: { file: new Blob(["the bytes of a ROM"]) },
    run: ({ file }) => {
      if (!(file instanceof Blob) && !(file instanceof ArrayBuffer)) throw invalid("file is a File, a Blob or an ArrayBuffer");
      return roms.open(file instanceof Blob ? file : new Blob([file]));
    },
  },
  "rom.forget": {
    help: "Remove the copy of the ROM kept in this browser. The open ROM stays until the page closes.",
    params: NOTHING,
    result: NOTHING,
    example: {},
    run: async () => {
      await roms.forget();
      return {};
    },
  },
});

function kindOf<Kind extends string>(params: Record<string, unknown>, kinds: readonly Kind[]): Kind {
  const kind = kinds.find((known) => known === params["kind"]);
  if (kind === undefined) throw invalid(`kind is one of ${kinds.join(", ")}`);
  return kind;
}

const fileMethods = (files: Files): PageMethods => ({
  "file.choose": {
    help: "Show the file chooser of the browser. It answers to the action of a person only: a program calls rom.load or song.open.",
    params: CHOICE,
    result: NOTHING,
    example: { kind: "rom" },
    run: (params) => {
      files.choose(kindOf(params, ["rom", "project"]));
      return {};
    },
  },
  "file.save": {
    help: "Download the project or the last export as a file.",
    params: { ...CHOICE, properties: { kind: { enum: ["project", "export"] } } },
    result: SAVED,
    example: { kind: "project" },
    run: (params) => files.save(kindOf(params, ["project", "export"])),
  },
  "export.take": {
    help: "The bytes of the last finished export, as a Blob, or null.",
    params: NOTHING,
    result: { description: "A Blob or null" },
    example: {},
    run: () => files.exported(),
  } satisfies PageMethod,
});

function idOf({ id }: Record<string, unknown>): string {
  if (typeof id !== "string") throw invalid("id is the name of a kept song");
  return id;
}

const projectMethods = (projects: Projects, files: Files): PageMethods => ({
  "project.list": {
    help: "The songs kept in this browser that no tab shows and no file holds.",
    params: NOTHING,
    result: { type: "array", items: KEPT },
    example: {},
    run: async () => (await projects.refresh()).map((song) => ({ ...song })),
  },
  "project.open": {
    help: "Open a kept song in this tab. A song with changes that it replaces is kept.",
    params: KEPT_ID,
    result: NOTHING,
    example: { id: "4d3c1f0e-8a52-4c1b-9f6e-0b7a2d5c9e31" },
    run: async (params) => {
      await projects.open(idOf(params));
      return {};
    },
  },
  "project.save": {
    help: "Download a kept song as a file, readable or not.",
    params: KEPT_ID,
    result: SAVED,
    example: { id: "4d3c1f0e-8a52-4c1b-9f6e-0b7a2d5c9e31" },
    run: async (params) => files.saveProject(await projects.file(idOf(params))),
  },
  "project.delete": {
    help: "Delete a kept song for good.",
    params: KEPT_ID,
    result: NOTHING,
    example: { id: "4d3c1f0e-8a52-4c1b-9f6e-0b7a2d5c9e31" },
    run: async (params) => {
      await projects.remove(idOf(params));
      return {};
    },
  },
});

export const pageMethods = ({ model, session, files, roms, projects }: PageParts): PageMethods => ({
  ...viewMethods(model),
  ...clipboardMethods(model, session),
  ...romMethods(roms),
  ...projectMethods(projects, files),
  ...fileMethods(files),
});

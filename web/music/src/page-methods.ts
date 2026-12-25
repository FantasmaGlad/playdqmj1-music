import type { PageMethod, PageMethods } from "./api.ts";
import type { Autosave } from "./autosave.ts";
import type { NewNote, Note } from "./engine/contract.ts";
import { RequestError } from "./engine/contract.ts";
import type { Session } from "./engine/session.ts";
import type { Files } from "./files.ts";
import type { RomLoader } from "./rom/loader.ts";
import type { PageMethodName } from "./page-manual.ts";
import { PAGE_MANUAL } from "./page-manual.ts";
import type { Model } from "./view/model.ts";
import type { View } from "./view/view.ts";
import { checkedView, MAX_STEP } from "./view/view.ts";

const invalid = (message: string): RequestError => new RequestError(-32602, message, "out_of_range");

type Projects = Pick<Autosave, "refresh" | "open" | "file" | "remove">;
type PageParts = { model: Model; session: Session; files: Files; roms: RomLoader; projects: Projects };

const viewOf = ({ view }: Model): View => ({ ...view, selection: [...view.selection], export_options: { ...view.export_options } });

const viewMethods = (model: Model) => ({
  "view.get": () => viewOf(model),
  "view.set": (params: Record<string, unknown>) => {
    model.setView(checkedView(params, model.view, model.formats));
    return viewOf(model);
  },
});

const clipboardMethods = (model: Model, session: Session) => ({
  "clipboard.copy": (): readonly Note[] => {
    const notes = model.selectedNotes();
    if (notes.length > 0) model.clipboard = notes;
    return structuredClone(notes);
  },
  "clipboard.paste": ({ at = model.view.cursor_at }: Record<string, unknown>): Note[] => {
    if (!Number.isSafeInteger(at) || (at as number) < 0 || (at as number) > MAX_STEP) throw invalid("at is out of range");
    const { track, clipboard } = model;
    const start = Math.min(...clipboard.map((note) => note.at));
    if (!track || clipboard.length === 0) return [];
    const notes: NewNote[] = clipboard.map(({ at: from, key, velocity, length }) => ({ at: from - start + (at as number), key, velocity, length }));
    const added = session.request<Note[]>({ method: "note.add", params: { track: track.id, notes } });
    model.setView({ selection: added.map(({ id }) => id) });
    return added;
  },
});

const romMethods = (roms: RomLoader) => ({
  "rom.load": ({ file }: Record<string, unknown>) => {
    if (!(file instanceof Blob) && !(file instanceof ArrayBuffer)) throw invalid("file is a File, a Blob or an ArrayBuffer");
    return roms.open(file instanceof Blob ? file : new Blob([file]));
  },
  "rom.forget": async () => {
    await roms.forget();
    return {};
  },
});

function kindOf<Kind extends string>(params: Record<string, unknown>, kinds: readonly Kind[]): Kind {
  const kind = kinds.find((known) => known === params["kind"]);
  if (kind === undefined) throw invalid(`kind is one of ${kinds.join(", ")}`);
  return kind;
}

const fileMethods = (files: Files) => ({
  "file.choose": (params: Record<string, unknown>) => {
    files.choose(kindOf(params, ["rom", "project"]));
    return {};
  },
  "file.save": (params: Record<string, unknown>) => files.save(kindOf(params, ["project", "export"])),
  "export.take": () => files.exported(),
});

function idOf({ id }: Record<string, unknown>): string {
  if (typeof id !== "string") throw invalid("id is the name of a kept song");
  return id;
}

const projectMethods = (projects: Projects, files: Files) => ({
  "project.list": async () => (await projects.refresh()).map((song) => ({ ...song })),
  "project.open": async (params: Record<string, unknown>) => {
    await projects.open(idOf(params));
    return {};
  },
  "project.save": async (params: Record<string, unknown>) => files.saveProject(await projects.file(idOf(params))),
  "project.delete": async (params: Record<string, unknown>) => {
    await projects.remove(idOf(params));
    return {};
  },
});

export function pageMethods({ model, session, files, roms, projects }: PageParts): PageMethods {
  const runs: Readonly<Record<PageMethodName, PageMethod["run"]>> = {
    ...viewMethods(model),
    ...clipboardMethods(model, session),
    ...romMethods(roms),
    ...projectMethods(projects, files),
    ...fileMethods(files),
  };
  return Object.fromEntries(Object.entries(PAGE_MANUAL).map(([name, manual]) => [name, { ...manual, run: runs[name as PageMethodName] }]));
}

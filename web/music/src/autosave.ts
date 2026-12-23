import { RequestError } from "./engine/contract.ts";
import type { Session } from "./engine/session.ts";
import type { StoredEntry } from "./project-store.ts";
import { describe } from "./rom/protocol.ts";
import type { KeptSong, Model, Opening } from "./view/model.ts";

const QUIET_MS = 1_000;
const OWN_LOCK_WAIT_MS = 2_000;
export const OPENINGS: Readonly<Record<string, Opening["from"]>> = { "song.new": "new", "song.open": "file", "song.open_game": "game" };

export type StoredProject = {
  readonly title: string;
  readonly file: string;
  readonly unsaved: boolean;
  readonly opening: Opening;
  readonly changed: number;
};

export type AutosaveParts = {
  readonly store: {
    all(): Promise<readonly StoredEntry[]>;
    read(id: string): Promise<unknown>;
    write(id: string, project: StoredProject): Promise<void>;
    remove(id: string): Promise<void>;
  };
  readonly locks: { claim(id: string, patience: number): Promise<boolean>; release(id: string): Promise<void>; taken(): Promise<ReadonlySet<string>> };
  readonly tab: { last(): string | null; remember(id: string): void };
  readonly newId: () => string;
  readonly now: () => number;
  readonly open: (project: StoredProject) => void;
};

type Entry = { readonly id: string; readonly project: StoredProject | null };

function projectOf(value: unknown): StoredProject | null {
  if (typeof value !== "object" || value === null) return null;
  const { title, file, unsaved, opening, changed } = value as Partial<StoredProject>;
  const known = typeof title === "string" && typeof file === "string" && typeof unsaved === "boolean" && Number.isFinite(changed);
  return known && Number.isSafeInteger(opening?.lost) && ["new", "game", "file"].includes(opening?.from ?? "") ? (value as StoredProject) : null;
}

const absent = (): RequestError => new RequestError(-32000, "no song is kept under this name", "unknown_song");
const byInterest = (last: string | null) => (a: Entry, b: Entry): number =>
  Number(b.id === last) - Number(a.id === last) ||
  Number(b.project?.unsaved ?? false) - Number(a.project?.unsaved ?? false) ||
  (b.project?.changed ?? 0) - (a.project?.changed ?? 0);

export class Autosave {
  private readonly session: Session;
  private readonly model: Model;
  private readonly parts: AutosaveParts;
  private readonly last: string | null;
  private readonly unwritten = new Map<string, StoredProject>();
  private readonly refused = new Map<string, Exclude<KeptSong["state"], "ready">>();
  private id = "";
  private owned: Promise<boolean> = Promise.resolve(false);
  private untouched: number | null = null;
  private left: StoredProject | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private unlisted = false;

  constructor(session: Session, model: Model, parts: AutosaveParts) {
    this.session = session;
    this.model = model;
    this.parts = parts;
    this.last = parts.tab.last();
    session.on("song.changed", () => this.later());
  }

  begin(): void {
    this.untouched = this.model.song?.revision ?? null;
    this.own(this.parts.newId());
  }

  before(method: string): void {
    if (OPENINGS[method] !== undefined) this.left = this.model.unsaved && !this.model.abandoned ? this.current() : null;
  }

  after(method: string): void {
    if (OPENINGS[method] !== undefined && this.left) this.move(this.parts.newId());
    if (method === "file.save") this.now();
  }

  now(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.touched()) return;
    this.unwritten.set(this.id, this.current());
    this.parts.tab.remember(this.id);
    void this.flush();
  }

  leaving(): boolean {
    if (this.timer !== undefined) this.now();
    return this.model.keeping.failure === null || ![...this.unwritten.values()].some(({ unsaved }) => unsaved);
  }

  async resume(): Promise<void> {
    try {
      await this.takeBack(await this.entries());
    } catch (error) {
      this.fail(error);
    }
    try {
      await this.refresh();
    } catch (error) {
      this.unlisted = true;
      this.fail(error);
    }
  }

  async romOpened(): Promise<void> {
    const waiting = this.model.keeping.songs.find(({ state }) => state === "no_rom");
    for (const [id, state] of [...this.refused]) if (state === "no_rom") this.refused.delete(id);
    if (waiting && !this.touched()) await this.open(waiting.id);
    else if (waiting) await this.refresh();
  }

  async refresh(): Promise<readonly KeptSong[]> {
    const [entries, taken] = await Promise.all([this.entries(), this.parts.locks.taken()]);
    const free = entries.filter(({ id }) => id !== this.id && (!taken.has(id) || this.unwritten.has(id)));
    const songs = free.sort(byInterest(null)).flatMap(({ id, project }): KeptSong[] => {
      const state = project === null ? "unreadable" : (this.refused.get(id) ?? "ready");
      return project?.unsaved === false && state === "ready" ? [] : [{ id, title: project?.title ?? "", state }];
    });
    const known = new Set(this.model.keeping.songs.map(({ id }) => id));
    this.unlisted = false;
    this.model.setKeeping({ songs }, songs.some(({ id }) => !known.has(id)));
    return songs;
  }

  async open(id: string): Promise<void> {
    if (id === this.id) return;
    await this.take(id);
    try {
      const value = await this.read(id);
      if (id === this.id) return;
      if (value === undefined) throw absent();
      const project = projectOf(value);
      if (!project) throw new RequestError(-32000, "the kept song cannot be read", "invalid_file");
      this.before("song.open");
      this.show(id, project);
    } catch (error) {
      await this.giveBack(id);
      throw error;
    } finally {
      await this.refresh();
    }
  }

  async file(id: string): Promise<{ title: string; file: string }> {
    const value = await this.read(id);
    if (value === undefined) throw absent();
    const { title, file } = (value ?? {}) as Partial<StoredProject>;
    return { title: typeof title === "string" ? title : "", file: typeof file === "string" ? file : JSON.stringify(value) };
  }

  async remove(id: string): Promise<void> {
    await this.take(id);
    try {
      if (id === this.id) throw new RequestError(-32000, "this song is open in this tab", "in_use");
      this.unwritten.delete(id);
      await this.parts.store.remove(id);
    } finally {
      await this.giveBack(id);
      await this.refresh();
    }
  }

  private later(): void {
    this.timer ??= setTimeout(() => this.now(), QUIET_MS);
  }

  private touched(): boolean {
    return this.model.song !== null && this.model.song.revision !== this.untouched;
  }

  private current(): StoredProject {
    const { song, unsaved, opening } = this.model;
    const { file } = this.session.request<{ file: string }>({ method: "song.save" });
    return { title: song?.title ?? "", file, unsaved, opening, changed: this.parts.now() };
  }

  private own(id: string): void {
    this.id = id;
    this.owned = this.parts.locks.claim(id, 0).catch((error: unknown) => {
      this.fail(error);
      return false;
    });
  }

  private move(id: string): void {
    const { id: before, left } = this;
    this.left = null;
    if (left) this.unwritten.set(before, left);
    this.own(id);
    void this.flush().then(() => this.refresh()).catch((error: unknown) => this.fail(error));
  }

  private show(id: string, project: StoredProject): void {
    const before = this.left ? null : this.id;
    try {
      this.parts.open(project);
    } catch (error) {
      if (error instanceof RequestError) this.refused.set(id, error.reason === "no_rom" ? "no_rom" : "unreadable");
      throw error;
    }
    this.refused.delete(id);
    this.parts.tab.remember(id);
    this.move(id);
    if (before !== null) this.drop(before).catch((error: unknown) => this.fail(error));
  }

  private async drop(id: string): Promise<void> {
    this.unwritten.delete(id);
    try {
      await this.parts.store.remove(id);
    } finally {
      await this.giveBack(id);
    }
  }

  private async takeBack(entries: Entry[]): Promise<void> {
    for (const { id } of entries.sort(byInterest(this.last))) {
      if (this.touched() || (await this.resumed(id, id === this.last ? OWN_LOCK_WAIT_MS : 0))) break;
    }
    for (const { id, project } of entries) if (project?.unsaved === false && !this.refused.has(id)) await this.tidy(id);
  }

  private async resumed(id: string, patience: number): Promise<boolean> {
    if (!(await this.parts.locks.claim(id, patience))) return false;
    try {
      const project = projectOf(await this.read(id));
      if (!project || this.touched()) return false;
      this.show(id, project);
      return true;
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
      console.warn(describe(error));
      return error.reason === "no_rom";
    } finally {
      await this.giveBack(id);
    }
  }

  private async tidy(id: string): Promise<void> {
    if (id === this.id || !(await this.parts.locks.claim(id, 0))) return;
    try {
      if (projectOf(await this.read(id))?.unsaved === false) await this.parts.store.remove(id);
    } finally {
      await this.giveBack(id);
    }
  }

  private async take(id: string): Promise<void> {
    if (await this.parts.locks.claim(id, 0)) return;
    await this.refresh();
    throw new RequestError(-32000, "this song is open in another tab", "in_use");
  }

  private async giveBack(id: string): Promise<void> {
    if (id !== this.id && !this.unwritten.has(id)) await this.parts.locks.release(id);
  }

  private async read(id: string): Promise<unknown> {
    return this.unwritten.get(id) ?? (await this.parts.store.read(id));
  }

  private async entries(): Promise<Entry[]> {
    const stored = (await this.parts.store.all()).filter(({ id }) => !this.unwritten.has(id));
    return [...stored, ...[...this.unwritten].map(([id, value]) => ({ id, value }))].map(({ id, value }) => ({ id, project: projectOf(value) }));
  }

  private async flush(): Promise<void> {
    try {
      await Promise.all([...this.unwritten].map(([id, project]) => this.write(id, project)));
      if (this.unwritten.size > 0) return;
      this.model.setKeeping({ failure: null });
      if (this.unlisted) await this.refresh();
    } catch (error) {
      this.fail(error);
    }
  }

  private async write(id: string, project: StoredProject): Promise<void> {
    if (id === this.id && !(await this.owned)) return;
    if (this.unwritten.get(id) !== project) return;
    await this.parts.store.write(id, project);
    if (this.unwritten.get(id) !== project) return;
    this.unwritten.delete(id);
    await this.giveBack(id);
  }

  private fail(error: unknown): void {
    const failure = describe(error);
    console.warn(failure);
    this.model.setKeeping({ failure }, this.model.keeping.failure === null);
  }
}

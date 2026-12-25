import { RequestError } from "./engine/contract.ts";
import type { Session } from "./engine/session.ts";
import type { StoredEntry } from "./project-store.ts";
import { SlowStorage } from "./project-store.ts";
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
  readonly askToLast: () => Promise<void>;
  readonly isInHand: () => boolean;
};

type Label = Omit<StoredProject, "file">;
type Entry = { readonly id: string; readonly label: Label | null };

function labelOf(value: unknown): Label | null {
  if (typeof value !== "object" || value === null) return null;
  const { title, unsaved, opening, changed } = value as Partial<Label>;
  const known = typeof title === "string" && typeof unsaved === "boolean" && Number.isFinite(changed);
  return known && Number.isSafeInteger(opening?.lost) && ["new", "game", "file"].includes(opening?.from ?? "") ? (value as Label) : null;
}

const projectOf = (value: unknown): StoredProject | null =>
  labelOf(value) && typeof (value as Partial<StoredProject>).file === "string" ? (value as StoredProject) : null;

const absent = (): RequestError => new RequestError(-32000, "no song is kept under this name", "unknown_song");
const byInterest = (last: string | null) => (a: Entry, b: Entry): number =>
  Number(b.id === last) - Number(a.id === last) ||
  Number(b.label?.unsaved ?? false) - Number(a.label?.unsaved ?? false) ||
  (b.label?.changed ?? 0) - (a.label?.changed ?? 0);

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
  private opened: number | undefined;
  private hasAsked = false;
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
    this.opened = this.model.song?.revision;
    this.own(this.parts.newId());
  }

  before(method: string): void {
    if (OPENINGS[method] !== undefined) this.left = this.model.unsaved && !this.model.abandoned ? this.current() : null;
  }

  after(method: string): void {
    if (OPENINGS[method] !== undefined) this.opened = this.model.song?.revision;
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
    if (this.hasAsked || !this.model.unsaved || this.model.song?.revision === this.opened) return;
    this.hasAsked = true;
    void this.parts.askToLast();
  }

  leaving(): boolean {
    if (this.timer !== undefined) this.now();
    return this.model.keeping.failure === null || ![...this.unwritten.values()].some(({ unsaved }) => unsaved);
  }

  async resume(): Promise<void> {
    try {
      await this.takeBack(await this.entries());
    } catch (error) {
      this.failed(error, () => this.resumeLate());
    }
    await this.list();
  }

  async romOpened(): Promise<void> {
    const waiting = this.model.keeping.songs.find(({ state }) => state === "no_rom");
    for (const [id, state] of [...this.refused]) if (state === "no_rom") this.refused.delete(id);
    if (waiting && !this.isTaken()) await this.open(waiting.id);
    else if (waiting) await this.refresh();
  }

  async refresh(): Promise<readonly KeptSong[]> {
    const entries = await this.entries();
    const taken = await this.parts.locks.taken();
    const free = entries.filter(({ id }) => id !== this.id && (!taken.has(id) || this.unwritten.has(id)));
    const songs = free.sort(byInterest(null)).flatMap(({ id, label }): KeptSong[] => {
      const state = label === null ? "unreadable" : (this.refused.get(id) ?? "ready");
      return label?.unsaved === false && state === "ready" ? [] : [{ id, title: label?.title ?? "", state }];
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
      if (!project) throw this.unreadable(id);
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

  private async resumeLate(): Promise<void> {
    await this.takeBack(await this.entries());
    this.unlisted = true;
    await this.flush();
  }

  private async list(): Promise<void> {
    try {
      await this.refresh();
    } catch (error) {
      this.unlisted = true;
      this.failed(error, () => this.flush());
    }
  }

  private later(): void {
    this.timer ??= setTimeout(() => this.now(), QUIET_MS);
  }

  private touched(): boolean {
    return this.model.song !== null && this.model.song.revision !== this.untouched;
  }

  private isTaken(): boolean {
    return this.touched() || this.parts.isInHand();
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
    void this.flush().then(() => this.list());
  }

  private show(id: string, project: StoredProject): void {
    const before = this.left ? null : this.id;
    try {
      this.parts.open(project);
    } catch (error) {
      if (error instanceof RequestError) this.refused.set(id, error.reason === "no_rom" || error.reason === "other_version" ? error.reason : "unreadable");
      throw error;
    }
    this.opened = this.model.song?.revision;
    this.refused.delete(id);
    this.parts.tab.remember(id);
    this.move(id);
    if (before !== null) this.drop(before).catch((error: unknown) => this.failed(error, () => this.flush()));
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
      if (this.isTaken() || (await this.resumed(id, id === this.last ? OWN_LOCK_WAIT_MS : 0))) break;
    }
    for (const { id, label } of entries) if (label?.unsaved === false && !this.refused.has(id)) await this.tidy(id);
  }

  private async resumed(id: string, patience: number): Promise<boolean> {
    if (!(await this.parts.locks.claim(id, patience))) return false;
    try {
      const project = projectOf(await this.read(id));
      if (!project) throw this.unreadable(id);
      if (this.isTaken()) return false;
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

  private unreadable(id: string): RequestError {
    this.refused.set(id, "unreadable");
    return new RequestError(-32000, "the kept song cannot be read", "invalid_file");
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
    return [...stored, ...[...this.unwritten].map(([id, value]) => ({ id, value }))].map(({ id, value }) => ({ id, label: labelOf(value) }));
  }

  private async flush(): Promise<void> {
    try {
      await Promise.all([...this.unwritten].map(([id, project]) => this.write(id, project)));
      if (this.unwritten.size > 0) return;
      this.model.setKeeping({ failure: null });
      if (this.unlisted) await this.refresh();
    } catch (error) {
      this.failed(error, () => this.flush());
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

  private failed(error: unknown, again: () => Promise<void>): void {
    this.fail(error);
    if (error instanceof SlowStorage) error.work.then(again).catch((late: unknown) => this.failed(late, again));
  }

  private fail(error: unknown): void {
    const failure = describe(error);
    console.warn(failure);
    this.model.setKeeping({ failure }, this.model.keeping.failure === null);
  }
}

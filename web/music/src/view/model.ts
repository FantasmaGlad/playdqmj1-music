import type { Budget, Call, ExportEstimate, ExportStatus, GameSong, Instrument, Note, RomStatus, Song, Track, Transport } from "../engine/contract.ts";
import { RequestError } from "../engine/contract.ts";
import type { Session } from "../engine/session.ts";
import type { ExportFormat, Options } from "../exports.ts";
import { resolved } from "../exports.ts";
import { describe } from "../rom/protocol.ts";
import type { Frame } from "./frame.ts";
import type { View } from "./view.ts";
import { FIRST_VIEW } from "./view.ts";

export type Draft = {
  readonly added: readonly Note[];
  readonly hidden: ReadonlySet<number>;
  readonly frame: { readonly from: number; readonly to: number; readonly low: number; readonly high: number } | null;
};
export const NO_DRAFT: Draft = { added: [], hidden: new Set(), frame: null };

export type Opening = { readonly from: "new" | "game" | "file"; readonly lost: number };
export type KeptSong = { readonly id: string; readonly title: string; readonly state: "ready" | "no_rom" | "other_version" | "unreadable" };
type Keeping = { readonly songs: readonly KeptSong[]; readonly failure: string | null };
const DRAWN = ["track", "grid", "beats", "left", "top", "step_width", "key_height", "setting", "cursor_at", "cursor_key", "selection", "settings"] as const;
const NEW_SONG: Opening = { from: "new", lost: 0 };

const NO_ROM: RomStatus = { loaded: false, region: null, game_code: null, songs: 0, unreadable_songs: 0 };
const NO_EXPORT: ExportStatus = { state: "idle", progress: 0, bytes: 0 };

export class Model {
  readonly formats: readonly ExportFormat[];
  view: View;
  draft: Draft = NO_DRAFT;
  rom: RomStatus = NO_ROM;
  songs: readonly GameSong[] = [];
  exported: ExportStatus = NO_EXPORT;
  estimate: ExportEstimate | RequestError | null = null;
  budget: Budget | null = null;
  opening: Opening = NEW_SONG;
  clipboard: readonly Note[] = [];
  savedRevision: number | null = null;
  abandoned = false;
  silent = false;
  deleting: KeptSong | null = null;
  keeping: Keeping = { songs: [], failure: null };
  replacement: readonly Call[] = [];
  private readonly session: Session;
  private readonly frame: Frame;
  private currentSong: Song | null = null;
  private songStale = false;
  private currentTransport: Transport | null = null;
  private transportJson = "";
  private readingExport = false;
  private estimated = "";
  private readonly notes = new Map<number, readonly Note[]>();
  private readonly instruments = new Map<string, readonly Instrument[]>();

  constructor(session: Session, frame: Frame) {
    this.session = session;
    this.frame = frame;
    this.formats = session.request<{ exports: ExportFormat[] }>({ method: "contract" }).exports;
    this.view = { ...FIRST_VIEW, export_format: this.formats[0]?.format ?? "" };
    session.on("song.changed", () => this.songChanged());
    session.on("transport.changed", () => this.refreshTransport());
    session.on("export.changed", () => this.refreshExport());
  }

  get song(): Song | null {
    if (this.songStale) {
      this.songStale = false;
      this.currentSong = this.session.request<Song>({ method: "song.get" });
    }
    return this.currentSong;
  }

  get track(): Track | null {
    const tracks = this.song?.tracks ?? [];
    return tracks.find(({ id }) => id === this.view.track) ?? tracks[0] ?? null;
  }

  get transport(): Transport | null {
    return this.currentTransport;
  }

  get exportFormat(): ExportFormat {
    const format = this.formats.find(({ format: name }) => name === this.view.export_format) ?? this.formats[0];
    if (!format) throw new Error("the engine has no format of export");
    return format;
  }

  get exportOptions(): Options {
    return resolved(this.exportFormat, this.view.export_options, this.transport?.quality ?? "ultra");
  }

  get exportParams(): Record<string, unknown> {
    return { format: this.exportFormat.format, ...this.exportOptions };
  }

  get unsaved(): boolean {
    return this.song !== null && this.song.revision !== this.savedRevision;
  }

  get losesMore(): boolean {
    return (this.budget?.lost.length ?? 0) > this.opening.lost;
  }

  opened(from: Opening["from"]): void {
    this.refreshBudget();
    this.opening = { from, lost: this.budget?.lost.length ?? 0 };
  }

  notesOf(track: number): readonly Note[] {
    const known = this.notes.get(track);
    if (known) return known;
    const notes = this.session.request<Note[]>({ method: "note.list", params: { track } }).sort((a, b) => a.at - b.at || a.key - b.key);
    this.notes.set(track, notes);
    return notes;
  }

  selectedNotes(): readonly Note[] {
    const { track } = this;
    if (!track || this.view.selection.length === 0) return [];
    const selected = new Set(this.view.selection);
    return this.notesOf(track.id).filter(({ id }) => selected.has(id));
  }

  instrumentsOf(song: Song): readonly Instrument[] {
    const key = JSON.stringify(song.bank);
    const known = this.instruments.get(key);
    if (known) return known;
    let found: readonly Instrument[] = [];
    try {
      found = this.session.request<Instrument[]>({ method: "rom.instruments", params: { bank: song.bank } });
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
      console.warn(describe(error));
    }
    this.instruments.set(key, found);
    return found;
  }

  setView(change: Partial<View>): View {
    const before = this.view;
    const moved = change.track !== undefined && change.track !== this.view.track;
    this.view = { ...this.view, ...(moved && { selection: [] }), ...change };
    this.frame.mark("view");
    if (DRAWN.some((name) => this.view[name] !== before[name])) this.frame.mark("scene");
    return this.view;
  }

  setKeeping(change: Partial<Keeping>, shown = false): void {
    this.keeping = { ...this.keeping, ...change };
    this.frame.mark("kept");
    if (shown) this.setView({ kept: true });
  }

  setDraft(draft: Draft): void {
    this.draft = draft;
    this.frame.mark("draft");
  }

  setRom(rom: RomStatus): void {
    this.rom = rom;
    this.estimated = "";
    this.instruments.clear();
    this.songs = rom.loaded ? this.session.request<GameSong[]>({ method: "rom.songs", params: { kind: "all" } }) : [];
    this.frame.mark("rom", "songs", "song");
  }

  refreshTransport(): void {
    const status = this.session.request<Transport>({ method: "transport.status" });
    const transport = this.silent ? { ...status, voices: [] } : status;
    const json = JSON.stringify(transport);
    if (json === this.transportJson) return;
    this.transportJson = json;
    this.currentTransport = transport;
    this.frame.mark("transport");
  }

  refreshExport(): void {
    if (this.readingExport) return;
    this.readingExport = true;
    try {
      this.exported = this.session.exportStatus();
    } finally {
      this.readingExport = false;
    }
    this.frame.mark("export");
  }

  refreshEstimate(): void {
    const params = this.exportParams;
    const asked = JSON.stringify(params);
    if (asked === this.estimated) return;
    this.estimated = asked;
    try {
      this.estimate = this.session.request<ExportEstimate>({ method: "export.estimate", params });
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
      this.estimate = error;
    }
  }

  refreshBudget(): void {
    this.budget = this.song ? this.session.request<Budget>({ method: "budget.get" }) : null;
    this.frame.mark("budget");
  }

  private songChanged(): void {
    this.songStale = true;
    this.estimated = "";
    this.notes.clear();
    this.frame.mark("song");
  }
}

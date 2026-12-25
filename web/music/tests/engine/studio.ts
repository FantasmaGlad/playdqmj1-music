import type { Bank, Budget, ExportEstimate, ExportStatus, Note, Setting, Song, Track, Transport } from "../../src/engine/contract.ts";
import { formatsOf } from "../../docs/commands.ts";
import type { ExportFormat, Options } from "../../src/exports.ts";
import { resolved } from "../../src/exports.ts";
import { CONTRACT, faultOfParams, faultOfResult } from "./contract.ts";
import type { FakeSong, FakeTrack } from "./songs.ts";
import { GAME_SONGS, gameSong } from "./songs.ts";

type Params = {
  title: string; bank: Bank; id: number; file: string; name: string; program: number;
  track: number; notes: Note[]; ids: number[]; at: number; from?: number; start: number | null; steps?: number; key: number; velocity: number; format: string;
};
type Method = (params: Params) => unknown;

const STEPS_PER_SECOND = 96;
const DEFAULT_STEPS = 768;
const EXPORT_SLICES = 4;
const SONG_VERSION = 2;
export const FAILING = "Fails";

class Refusal extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(reason.replaceAll("_", " "));
    this.reason = reason;
  }
}

class AudioMessage {
  tag(): number {
    return 1;
  }

  take_payload(): Uint8Array {
    return new Uint8Array(4);
  }

  free(): void {}
}

class ExportPiece {
  private readonly bytes = new TextEncoder().encode("SOUND FILE");

  at(): undefined {}

  take_bytes(): Uint8Array {
    return this.bytes;
  }

  free(): void {}
}

export class Studio {
  readonly calls: string[] = [];
  private song: FakeSong = { title: "", bank: { source: "console" }, tracks: [] };
  private past: FakeSong[] = [];
  private future: FakeSong[] = [];
  private revision = 0;
  private lastId = 0;
  private rom = false;
  private events: string[] = [];
  private audio: AudioMessage[] = [];
  private piece: ExportPiece | undefined;
  private held: { track: number; key: number } | null = null;
  private exporting: ExportStatus = { state: "idle", progress: 0, bytes: 0 };
  private transport: Pick<Transport, "state" | "at" | "volume" | "quality"> = { state: "stopped", at: 0, volume: 100, quality: "high" };
  private readonly methods: Readonly<Record<string, Method>>;
  private readonly contract: typeof CONTRACT;
  private readonly formats: readonly ExportFormat[];

  constructor(contract = CONTRACT) {
    this.contract = contract;
    this.formats = formatsOf(contract);
    this.methods = { ...this.songMethods(), ...this.trackMethods(), ...this.noteMethods(), ...this.soundMethods(), ...this.otherMethods() };
  }

  free(): void {}

  request(json: string): string {
    const { id, method, params = {} as Params } = JSON.parse(json) as { id: number; method: string; params?: Params };
    this.calls.push(method);
    const run = this.methods[method];
    if (!run) return JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: `no method ${method}` } });
    const fault = faultOfParams(method, params, this.contract);
    if (fault) {
      const error = fault.kind === "range" ? { code: -32000, message: fault.message, data: { reason: "out_of_range" } } : { code: -32602, message: fault.message };
      return JSON.stringify({ jsonrpc: "2.0", id, error });
    }
    try {
      const result = run(params);
      const wrong = faultOfResult(method, result, this.contract);
      if (wrong) throw new Error(`the false engine answers ${method} out of its contract: ${wrong.message}`);
      return JSON.stringify({ jsonrpc: "2.0", id, result });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message: error.message, data: { reason: error.reason } } });
    }
  }

  attach_rom(bytes: Uint8Array): string {
    const known = String.fromCharCode(...bytes.subarray(0, 4)) === "FAKE";
    if (!known) return JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "not a ROM", data: { reason: "invalid_file" } } });
    this.rom = true;
    return JSON.stringify({ jsonrpc: "2.0", id: null, result: this.status() });
  }

  take_audio(): AudioMessage | undefined {
    return this.audio.shift();
  }

  report_audio(words: Uint32Array): void {
    if (this.transport.state !== "playing") return;
    const [frames = 0, rate = 1] = words;
    this.transport.at = Math.floor(this.transport.at + (frames / rate) * STEPS_PER_SECOND);
    if (this.transport.at >= this.steps()) this.transport = { ...this.transport, state: "stopped", at: 0 };
    this.notify("transport.changed");
  }

  step_export(): boolean {
    if (this.exporting.state !== "running") return false;
    if (this.song.title === FAILING) {
      this.exporting = { ...this.exporting, state: "failed", reason: "too_large" };
      this.notify("export.changed", { state: "failed" });
      return false;
    }
    const progress = this.exporting.progress + 1 / EXPORT_SLICES;
    this.exporting = { ...this.exporting, progress };
    if (progress < 1) return true;
    this.piece = new ExportPiece();
    this.exporting = { ...this.exporting, state: "done", progress: 1, bytes: this.piece.take_bytes().length };
    this.notify("export.changed", { state: "done" });
    return false;
  }

  take_export_piece(): ExportPiece | undefined {
    const { piece } = this;
    this.piece = undefined;
    return piece;
  }

  take_export_block(): undefined {}

  give_export_part(): void {}

  refuse_export_block(): void {}

  file_name(title: string): string {
    return title.replace(/[:/ ]+/g, " ") || "song";
  }

  take_event(): string | undefined {
    return this.events.shift();
  }

  private notify(method: string, params: object = { revision: this.revision }): void {
    this.events.push(JSON.stringify({ jsonrpc: "2.0", method, params }));
  }

  private exports(state: "idle" | "running", file: Partial<ExportStatus> = {}): ExportStatus {
    this.exporting = { state, progress: 0, bytes: 0, ...file };
    this.notify("export.changed", { state });
    return this.exporting;
  }

  private nextId = (): number => ++this.lastId;
  private steps = (): number => Math.max(0, ...this.song.tracks.map(({ steps }) => steps));
  private status = (): unknown => ({ loaded: this.rom, region: this.rom ? "EUR" : null, game_code: this.rom ? "AJRP" : null, songs: this.rom ? GAME_SONGS.length : 0, unreadable_songs: 0 });

  private changed<T>(change: () => T): T {
    this.revision += 1;
    this.notify("song.changed");
    return change();
  }

  private edit<T>(change: () => T): T {
    this.past.push(structuredClone(this.song));
    this.future = [];
    return this.changed(change);
  }

  private replace(song: FakeSong): Song {
    this.song = song;
    this.past = [];
    this.future = [];
    if (this.exporting.state !== "idle") this.exports("idle");
    this.transport = { ...this.transport, state: "stopped", at: 0 };
    this.notify("transport.changed");
    return this.changed(() => this.current());
  }

  private shown({ list, ...track }: FakeTrack): Track {
    return { ...track, notes: list.length };
  }

  private current(): Song {
    const tempos = this.song.tracks.flatMap(({ settings }) => settings.flatMap((each) => (each.name === "tempo" && "value" in each ? [{ at: each.at, bpm: each.value, written: true }] : []))).sort((a, b) => a.at - b.at);
    return {
      title: this.song.title,
      bank: this.song.bank,
      revision: this.revision,
      can_undo: this.past.length > 0,
      can_redo: this.future.length > 0,
      steps: this.steps(),
      tempos: tempos.some(({ at }) => at === 0) ? tempos : [{ at: 0, bpm: 120, written: false }, ...tempos],
      tracks: this.song.tracks.map((track) => this.shown(track)),
    };
  }

  private track(id: unknown): FakeTrack {
    const track = this.song.tracks.find((each) => each.id === id);
    if (!track) throw new Refusal("unknown_track");
    return track;
  }

  private note(track: FakeTrack, id: number): Note {
    const note = track.list.find((each) => each.id === id);
    if (!note) throw new Refusal("unknown_event");
    return note;
  }

  private checked<Checked extends Omit<Note, "id">>(note: Checked): Checked {
    if (note.at < 0 || note.key < 0 || note.key > 127 || note.velocity < 1 || note.velocity > 127 || note.length < 1) throw new Refusal("out_of_range");
    return note;
  }

  private step(from: FakeSong[], to: FakeSong[]): unknown {
    const song = from.pop();
    if (song) {
      to.push(this.song);
      this.song = song;
      this.changed(() => undefined);
    }
    return { revision: this.revision, can_undo: this.past.length > 0, can_redo: this.future.length > 0 };
  }

  private songMethods(): Record<string, Method> {
    return {
      "song.new": ({ title, bank }) => this.replace({ title, bank, tracks: [] }),
      "song.open_game": ({ id }) => {
        if (!this.rom) throw new Refusal("no_rom");
        const song = GAME_SONGS.find((each) => each.id === id);
        if (!song) throw new Refusal("unknown_song");
        return this.replace(gameSong(song, this.nextId));
      },
      "song.open": ({ file }) => {
        let parsed: { version?: number; song: FakeSong };
        try {
          parsed = JSON.parse(file) as typeof parsed;
        } catch {
          throw new Refusal("invalid_file");
        }
        const { version = SONG_VERSION, song } = parsed;
        if (version !== SONG_VERSION) throw new Refusal("other_version");
        if (song.bank.source === "rom" && !this.rom) throw new Refusal("no_rom");
        this.lastId = Math.max(this.lastId, ...song.tracks.flatMap(({ id, list, settings }) => [id, ...[...list, ...settings].map((each) => each.id)]));
        return this.replace(song);
      },
      "song.save": () => ({ file: JSON.stringify({ format: "playdqmj1-song", version: SONG_VERSION, song: this.song }) }),
      "song.get": () => this.current(),
      "song.rename": ({ title }) => this.edit(() => { this.song.title = title; return this.current(); }),
      "song.loop": ({ start, steps }) => this.edit(() => {
        for (const track of this.song.tracks) Object.assign(track, { loop_start: start, ...(steps !== undefined && { steps }) });
        return this.current();
      }),
      "song.undo": () => this.step(this.past, this.future),
      "song.redo": () => this.step(this.future, this.past),
    };
  }

  private trackMethods(): Record<string, Method> {
    return {
      "track.add": ({ name, program }) => {
        if (this.song.tracks.length === 16) throw new Refusal("out_of_range");
        return this.edit(() => {
          const track = { id: this.nextId(), name, program, muted: false, solo: false, steps: DEFAULT_STEPS, loop_start: null, settings: [], list: [] };
          this.song.tracks.push(track);
          return this.shown(track);
        });
      },
      "track.update": ({ track: id, ...change }) => {
        const track = this.track(id);
        return this.edit(() => this.shown(Object.assign(this.track(track.id), change)));
      },
      "track.remove": ({ track: id }) => {
        const removed = this.track(id);
        return this.edit(() => {
          this.song.tracks = this.song.tracks.filter((track) => track !== removed);
          return { revision: this.revision };
        });
      },
    };
  }

  private noteMethods(): Record<string, Method> {
    return {
      "note.list": ({ track }) => this.track(track).list,
      "note.add": ({ track: id, notes }) => {
        const added = notes.map((note) => ({ ...this.checked(note), id: this.nextId() }));
        this.track(id);
        return this.edit(() => {
          const track = this.track(id);
          track.list.push(...added);
          track.steps = Math.max(track.steps, ...added.map(({ at, length }) => at + length));
          return added;
        });
      },
      "note.update": ({ track: id, notes }) => {
        const track = this.track(id);
        const updated = notes.map((change) => this.checked({ ...this.note(track, change.id), ...change }));
        return this.edit(() => {
          const byId = new Map(updated.map((note) => [note.id, note]));
          const target = this.track(id);
          target.list = target.list.map((note) => byId.get(note.id) ?? note);
          return updated;
        });
      },
      "note.remove": ({ track: id, ids }) => {
        const track = this.track(id);
        for (const each of ids) this.note(track, each);
        return this.edit(() => {
          const target = this.track(id);
          target.list = target.list.filter((note) => !ids.includes(note.id));
          return { revision: this.revision };
        });
      },
      "setting.set": ({ track: id, ...setting }) => {
        this.track(id);
        return this.edit(() => {
          const target = this.track(id);
          const added = { ...setting, id: this.nextId() } as unknown as Setting;
          target.settings = [...target.settings.filter(({ at, name }) => at !== added.at || name !== added.name), added];
          return added;
        });
      },
      "setting.remove": ({ track: id, ids }) => {
        this.track(id);
        return this.edit(() => {
          const target = this.track(id);
          target.settings = target.settings.filter((setting) => !ids.includes(setting.id));
          return { revision: this.revision };
        });
      },
    };
  }

  private sound(): Transport {
    const { at, state } = this.transport;
    const playing = state !== "playing" ? [] : this.song.tracks.flatMap((track) =>
      track.muted ? [] : track.list.filter((note) => note.at <= at && at < note.at + note.length).map(({ key, velocity }) => ({ track: track.id, key, level: velocity / 127 })));
    const voices = this.held ? [...playing, { ...this.held, level: 1 }] : playing;
    return { ...this.transport, seconds: at / STEPS_PER_SECOND, voices: voices.slice(0, 16).map((voice, channel) => ({ channel, ...voice })), lost_notes: 0, stolen_voices: 0, malformed_reports: 0, refused_orders: 0 };
  }

  private move(change: Partial<Transport>): Transport {
    this.transport = { ...this.transport, ...change };
    this.audio.push(new AudioMessage());
    this.notify("transport.changed");
    return this.sound();
  }

  private soundMethods(): Record<string, Method> {
    return {
      "transport.play": ({ from }) => this.move({ state: "playing", ...(from !== undefined && { at: from }) }),
      "transport.pause": () => this.move({ state: "paused" }),
      "transport.stop": () => {
        this.held = null;
        return this.move({ state: "stopped", at: 0 });
      },
      "transport.seek": ({ at }) => this.move({ at }),
      "transport.set": (change) => this.move(change),
      "transport.status": () => this.sound(),
      "transport.preview": ({ track, key, velocity }) => {
        this.track(track);
        this.held = velocity === 0 ? null : { track, key };
        this.move({});
        return {};
      },
    };
  }

  private otherMethods(): Record<string, Method> {
    return {
      describe: () => Object.keys(this.methods).map((name) => ({ name, help: name, params: {}, result: {}, example: {}, reasons: [], events: [] })),
      "rom.status": () => this.status(),
      "rom.songs": () => GAME_SONGS,
      "rom.instruments": () => [
        { program: 0, kind: "wave", low_key: 0, high_key: 127 },
        { program: 1, kind: "square", low_key: 0, high_key: 127 },
        { program: 2, kind: "drums", low_key: 36, high_key: 60 },
      ],
      contract: () => ({ version: 2, events: [], errors: [], reasons: [], exports: this.formats }),
      "export.start": ({ format: name, ...given }) => {
        if (this.exporting.state === "running") throw new Refusal("busy");
        const format = this.formats.find((each) => each.format === name);
        if (!format || this.steps() === 0) throw new Refusal("empty_song");
        const options = { format: name, ...resolved(format, given as unknown as Options, this.transport.quality) };
        return this.exports("running", { name: `${this.file_name(this.song.title)}.${name}`, mime: name === "wav" ? "audio/wav" : `application/x-${name}`, options });
      },
      "export.estimate": (): ExportEstimate => {
        if (this.steps() === 0) throw new Refusal("empty_song");
        return { seconds: 25, bytes: 4_800_000, exact: this.song.tracks.some(({ loop_start }) => loop_start !== null), approximate: false, losses: [], truncated: false };
      },
      "export.status": () => this.exporting,
      "export.cancel": () => this.exports("idle"),
      "budget.get": (): Budget => {
        const high = this.song.tracks.flatMap(({ id, list }) => list.filter(({ key }) => key > 100).map((note) => ({ track: id, id: note.id })));
        return { voices_peak: this.song.tracks.length, voices_limit: 16, lost: high, bytecode_bytes: 100 * this.song.tracks.length, truncated: false, halted: false };
      },
    };
  }
}

export default async function init(): Promise<void> {}

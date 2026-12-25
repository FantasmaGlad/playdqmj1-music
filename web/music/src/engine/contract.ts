export type RomStatus = { loaded: boolean; region: string | null; game_code: string | null; songs: number; unreadable_songs: number };
type SongKind = "music" | "effect";
export type GameSong = { id: number; name: string; bank: number; kind: SongKind; tracks: number; notes: number; steps: number; loops: boolean };
export type Instrument = { program: number; kind: "wave" | "square" | "noise" | "drums" | "split"; low_key: number; high_key: number };
export type Bank = { source: "console" } | { source: "rom"; id: number };

export type Setting = { id: number; at: number; name: string } & ({ value: number } | { min: number; max: number });
export type Track = {
  id: number;
  name: string;
  program: number;
  muted: boolean;
  solo: boolean;
  steps: number;
  loop_start: number | null;
  notes: number;
  settings: Setting[];
};
export type Song = {
  title: string;
  bank: Bank;
  revision: number;
  can_undo: boolean;
  can_redo: boolean;
  steps: number;
  tempos: { at: number; bpm: number; written: boolean }[];
  tracks: Track[];
};
export type Note = { id: number; at: number; key: number; velocity: number; length: number };
export type NewNote = Omit<Note, "id">;

export type Voice = { channel: number; track: number | null; key: number | null; level: number };
export type Quality = "classic" | "high" | "ultra";
export type Transport = {
  state: "stopped" | "playing" | "paused";
  at: number;
  seconds: number;
  volume: number;
  quality: Quality;
  voices: Voice[];
  lost_notes: number;
  stolen_voices: number;
  malformed_reports: number;
  refused_orders: number;
};
export type Budget = {
  voices_peak: number;
  voices_limit: number;
  lost: { track: number; id: number }[];
  bytecode_bytes: number;
  truncated: boolean;
  halted: boolean;
};
export type ExportStatus = { state: "idle" | "running" | "done" | "failed"; progress: number; bytes: number; name?: string; mime?: string; options?: Readonly<Record<string, unknown>>; reason?: string };
export type LossCause = "noise" | "square" | "voice";
export type ExportEstimate = { seconds: number; bytes: number; exact: boolean; approximate: boolean; losses: readonly { cause: LossCause; count: number }[]; truncated: boolean };
export type MethodHelp = { name: string; help: string; params: unknown; result: unknown; example: unknown; reasons: readonly string[]; events: readonly string[] };

export type Call = { method: string; params?: Record<string, unknown> };
export type Reason = "no_rom" | "unknown_song" | "unknown_track" | "unknown_event" | "out_of_range" | "too_large" | "no_room" | "empty_song" | "silent" | "invalid_file" | "other_version" | "busy" | "no_encoder" | "unsupported";

export const STEPS_PER_BEAT = 48;
export const KEYS = 128;
export const MAX_TRACKS = 16;
export const VOICES = 16;
export const MAX_VELOCITY = 127;

export class RequestError extends Error {
  readonly code: number;
  readonly reason: string | null;

  constructor(code: number, message: string, reason: string | null) {
    super(message);
    this.name = "RequestError";
    this.code = code;
    this.reason = reason;
  }
}

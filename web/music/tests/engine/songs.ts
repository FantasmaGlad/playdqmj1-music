import type { Bank, GameSong, Note, Setting, Track } from "../../src/engine/contract.ts";

export type FakeTrack = Omit<Track, "notes"> & { list: Note[] };
export type FakeSong = { title: string; bank: Bank; tracks: FakeTrack[] };

export const GAME_SONGS: readonly GameSong[] = [
  { id: 1, name: "SHORT_TUNE", bank: 1, kind: "music", tracks: 3, notes: 96, steps: 768, loops: true },
  { id: 2, name: "LARGE_TUNE", bank: 2, kind: "music", tracks: 16, notes: 5_000, steps: 15_024, loops: false },
  { id: 3, name: "DOOR_SOUND", bank: 1, kind: "effect", tracks: 1, notes: 2, steps: 96, loops: false },
  { id: 4, name: "EMPTY", bank: 1, kind: "effect", tracks: 0, notes: 0, steps: 0, loops: false },
];

const SCALE = [0, 2, 4, 7, 9, 12, 14, 16];

function settingsOf(index: number, nextId: () => number): Setting[] {
  const volume: Setting = { id: nextId(), at: 0, name: "volume", value: 100 - index };
  const pan: Setting = { id: nextId(), at: 0, name: "pan", value: 32 + index * 4 };
  const tempo: Setting = { id: nextId(), at: 0, name: "tempo", value: 120 };
  return index === 0 ? [tempo, volume, pan] : [volume, pan];
}

export function gameSong({ name, bank, tracks, notes, steps, loops }: GameSong, nextId: () => number): FakeSong {
  const each = Math.ceil(notes / Math.max(1, tracks));
  const gap = Math.floor(steps / Math.max(1, each));
  return {
    title: name,
    bank: { source: "rom", id: bank },
    tracks: Array.from({ length: tracks }, (_, index) => ({
      id: nextId(),
      name: `Track ${index + 1}`,
      program: index % 3,
      muted: false,
      solo: false,
      steps,
      loop_start: loops ? 0 : null,
      settings: settingsOf(index, nextId),
      list: Array.from({ length: Math.min(each, notes - index * each) }, (_, step) => ({
        id: nextId(),
        at: step * gap,
        key: 36 + (index % 5) * 12 + (SCALE[(step * 3 + index) % SCALE.length] ?? 0),
        velocity: 60 + ((step * 7) % 60),
        length: Math.max(6, gap - 2),
      })),
    })),
  };
}

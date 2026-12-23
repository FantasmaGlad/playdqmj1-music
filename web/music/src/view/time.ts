import type { Song } from "../engine/contract.ts";
import { STEPS_PER_BEAT } from "../engine/contract.ts";

const BLACK = new Set([1, 3, 6, 8, 10]);

export const isBlack = (key: number): boolean => BLACK.has(key % 12);
export const keyName = (key: number, names: readonly string[]): string => `${names[key % 12] ?? ""}${Math.floor(key / 12) - 1}`;

export type Moment = { bar: number; beat: number; step: number };

export function momentOf(at: number, beats: number): Moment {
  const beat = Math.floor(at / STEPS_PER_BEAT);
  return { bar: Math.floor(beat / beats) + 1, beat: (beat % beats) + 1, step: Math.floor(at % STEPS_PER_BEAT) };
}

export function positionText(at: number, beats: number): string {
  const { bar, beat, step } = momentOf(at, beats);
  return `${bar}.${beat}.${String(step).padStart(2, "0")}`;
}

export function timeText(seconds: number): string {
  const tenths = Math.floor(seconds * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.${tenths % 10}`;
}

export const snapDown = (at: number, grid: number): number => Math.floor(at / grid) * grid;
export const snapNear = (at: number, grid: number): number => Math.round(at / grid) * grid;

export type TempoSetting = { track: number; at: number; bpm: number };

export function tempoAt(song: Song, at: number): TempoSetting | null {
  let found: TempoSetting | null = null;
  for (const { id, settings } of song.tracks) {
    for (const setting of settings) {
      if (setting.name !== "tempo" || !("value" in setting) || setting.at > at) continue;
      if (found === null || setting.at >= found.at) found = { track: id, at: setting.at, bpm: setting.value };
    }
  }
  return found;
}

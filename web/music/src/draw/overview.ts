import type { Note, Song } from "../engine/contract.ts";
import { MAX_TRACKS } from "../engine/contract.ts";
import type { View } from "../view/view.ts";
import type { Palette } from "./palette.ts";
import { trackColor } from "./palette.ts";
import type { Surface } from "./surface.ts";

export type OverviewScene = {
  readonly song: Song;
  readonly view: View;
  readonly shownTrack: number | null;
  readonly shownWidth: number;
  readonly notesOf: (track: number) => readonly Note[];
};

const PAD = 4;

export const overviewSteps = (song: Song): number => Math.max(1, song.steps, ...song.tracks.map(({ steps }) => steps));

export function trackAt(song: Song, height: number, y: number): number | null {
  const row = Math.floor((y / height) * song.tracks.length);
  return song.tracks[Math.min(MAX_TRACKS - 1, row)]?.id ?? null;
}

function drawNotes(surface: Surface, notes: readonly Note[], steps: number, top: number, height: number): void {
  const { context, width } = surface;
  let [low, high] = [127, 0];
  for (const { key } of notes) [low, high] = [Math.min(low, key), Math.max(high, key)];
  const span = Math.max(12, high - low + 1);
  const thickness = Math.max(2, (height - PAD * 2) / span);
  context.beginPath();
  for (const { at, length, key } of notes) {
    const y = top + height - PAD - thickness - ((key - low) / span) * (height - PAD * 2 - thickness);
    context.rect((at / steps) * width, y, Math.max(1, (length / steps) * width), thickness);
  }
  context.fill();
}

export function drawOverview(surface: Surface, palette: Palette, { song, view, shownTrack, shownWidth, notesOf }: OverviewScene): void {
  const context = surface.clear(palette.panel);
  const steps = overviewSteps(song);
  const height = surface.height / Math.max(1, song.tracks.length);
  const soloed = song.tracks.some(({ solo }) => solo);
  song.tracks.forEach((track, index) => {
    const top = index * height;
    if (track.id === shownTrack) {
      context.fillStyle = palette["black-row"];
      context.fillRect(0, top, surface.width, height);
    }
    context.globalAlpha = track.muted || (soloed && !track.solo) ? 0.3 : 1;
    context.fillStyle = trackColor(palette, index);
    drawNotes(surface, notesOf(track.id), steps, top, height);
    context.globalAlpha = 1;
    context.fillStyle = palette.step;
    context.fillRect(0, top + height - 1, surface.width, 1);
    if (track.id !== shownTrack) return;
    context.strokeStyle = palette.choice;
    context.lineWidth = 2;
    context.strokeRect((view.left / steps) * surface.width + 1, top + 1, Math.max(6, (shownWidth / view.step_width / steps) * surface.width), height - 2);
  });
}

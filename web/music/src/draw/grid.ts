import type { Note, Track } from "../engine/contract.ts";
import { firstReaching, shownKeys, widthOf, xOf, yOf } from "../view/geometry.ts";
import type { Draft } from "../view/model.ts";
import { isBlack } from "../view/time.ts";
import type { View } from "../view/view.ts";
import { drawTimeLines } from "./lines.ts";
import type { Palette } from "./palette.ts";
import type { Surface } from "./surface.ts";

export type GridScene = {
  readonly view: View;
  readonly track: Track | null;
  readonly notes: readonly Note[];
  readonly longest: number;
  readonly lost: ReadonlySet<number>;
  readonly lostColor: string;
  readonly draft: Draft;
  readonly color: string;
  readonly focused: boolean;
};

const ROUNDING = 3;
const FAINTEST = 0.6;

function drawRows(surface: Surface, view: View, palette: Palette): void {
  const { context, width, height } = surface;
  const { low, high } = shownKeys(view, height);
  for (let key = low; key <= high; key += 1) {
    const y = yOf(view, key);
    if (isBlack(key)) {
      context.fillStyle = palette["black-row"];
      context.fillRect(0, y, width, view.key_height);
    }
    if (key % 12 === 0) {
      context.fillStyle = palette.beat;
      context.fillRect(0, Math.round(y + view.key_height) - 1, width, 1);
    }
  }
}

function drawBounds(surface: Surface, { view, track }: GridScene, palette: Palette): void {
  if (!track) return;
  const { context, width, height } = surface;
  const end = xOf(view, track.steps);
  if (track.steps > 0 && end < width) {
    context.globalAlpha = 0.5;
    context.fillStyle = palette.ground;
    context.fillRect(Math.max(0, end), 0, width - Math.max(0, end), height);
    context.globalAlpha = 1;
    context.fillStyle = palette.muted;
    context.fillRect(end, 0, 2, height);
  }
  if (track.loop_start === null) return;
  context.fillStyle = palette.playing;
  context.fillRect(xOf(view, track.loop_start) - 1, 0, 2, height);
}

function drawNote(surface: Surface, view: View, palette: Palette, note: Note, color: string, selected: boolean): void {
  const { context } = surface;
  const [x, y, width, height] = [xOf(view, note.at), yOf(view, note.key), widthOf(view, note), view.key_height];
  if (y + height < 0 || y > surface.height) return;
  context.beginPath();
  context.roundRect(x + 0.5, y + 1, Math.max(2, width - 1), height - 2, Math.min(ROUNDING, width / 3));
  context.globalAlpha = FAINTEST + (1 - FAINTEST) * (note.velocity / 127);
  context.fillStyle = color;
  context.fill();
  context.globalAlpha = 1;
  if (!selected) return;
  context.strokeStyle = palette.ink;
  context.lineWidth = 1.5;
  context.stroke();
}

function drawCursor(surface: Surface, { view, focused }: GridScene, palette: Palette): void {
  const { context, height } = surface;
  const x = Math.round(xOf(view, view.cursor_at));
  context.fillStyle = palette.choice;
  context.globalAlpha = focused ? 1 : 0.6;
  context.fillRect(x, 0, 1, height);
  if (focused) {
    context.strokeStyle = palette.choice;
    context.lineWidth = 2;
    context.strokeRect(x, yOf(view, view.cursor_key) + 1, Math.max(4, view.grid * view.step_width), view.key_height - 2);
  }
  context.globalAlpha = 1;
}

function drawFrame(surface: Surface, view: View, { frame }: Draft, palette: Palette): void {
  if (!frame) return;
  const { context } = surface;
  const [x, y] = [xOf(view, frame.from), yOf(view, frame.high)];
  const [width, height] = [xOf(view, frame.to) - x, yOf(view, frame.low - 1) - y];
  context.fillStyle = palette.choice;
  context.globalAlpha = 0.15;
  context.fillRect(x, y, width, height);
  context.globalAlpha = 1;
  context.strokeStyle = palette.choice;
  context.lineWidth = 1;
  context.strokeRect(x + 0.5, y + 0.5, width, height);
}

export function drawGrid(surface: Surface, palette: Palette, scene: GridScene): number {
  const { view, notes, longest, lost, lostColor, draft, color } = scene;
  surface.clear(palette.panel);
  drawRows(surface, view, palette);
  drawTimeLines(surface, view, palette);
  const selection = new Set(view.selection);
  const last = view.left + surface.width / view.step_width;
  let drawn = 0;
  for (let index = firstReaching(notes, view.left, longest); index < notes.length; index += 1) {
    const note = notes[index];
    if (!note || note.at > last) break;
    if (draft.hidden.has(note.id)) continue;
    const selected = selection.has(note.id);
    drawNote(surface, view, palette, note, lost.has(note.id) ? lostColor : selected ? palette.choice : color, selected);
    drawn += 1;
  }
  for (const note of draft.added) drawNote(surface, view, palette, note, palette.choice, true);
  drawBounds(surface, scene, palette);
  drawCursor(surface, scene, palette);
  drawFrame(surface, view, draft, palette);
  return drawn;
}

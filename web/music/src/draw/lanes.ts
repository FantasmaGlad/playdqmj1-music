import type { Note, Setting } from "../engine/contract.ts";
import { MAX_VELOCITY, STEPS_PER_BEAT } from "../engine/contract.ts";
import type { SettingRange } from "../engine/settings.ts";
import { firstReaching, xOf } from "../view/geometry.ts";
import type { View } from "../view/view.ts";
import { drawTimeLines } from "./lines.ts";
import type { Palette } from "./palette.ts";
import type { Surface } from "./surface.ts";

const PAD = 5;
export const POINT_RADIUS = 5;

export const levelOf = (height: number, [min, max]: SettingRange, value: number): number =>
  height - PAD - ((Math.min(max, Math.max(min, value)) - min) / (max - min)) * (height - PAD * 2);

export function valueAt(height: number, [min, max]: SettingRange, y: number): number {
  const ratio = (height - PAD - y) / (height - PAD * 2);
  return Math.round(min + Math.min(1, Math.max(0, ratio)) * (max - min));
}

export const VELOCITY_RANGE: SettingRange = [0, MAX_VELOCITY];

export function drawVelocities(surface: Surface, palette: Palette, view: View, notes: readonly Note[], color: string): void {
  const context = surface.clear(palette.panel);
  drawTimeLines(surface, view, palette);
  const selection = new Set(view.selection);
  const last = view.left + surface.width / view.step_width;
  for (let index = firstReaching(notes, view.left, 0); index < notes.length; index += 1) {
    const note = notes[index];
    if (!note || note.at > last) break;
    const y = levelOf(surface.height, VELOCITY_RANGE, note.velocity);
    context.fillStyle = selection.has(note.id) ? palette.choice : color;
    context.fillRect(xOf(view, note.at), y, 3, surface.height - y);
    context.fillRect(xOf(view, note.at), y, 7, 3);
  }
}

function drawPoint(surface: Surface, view: View, setting: Setting, range: SettingRange, next: number): void {
  const { context, height } = surface;
  const x = xOf(view, setting.at);
  const end = xOf(view, next);
  if (end < 0 || x > surface.width) return;
  const [low, high] = "value" in setting ? [setting.value, setting.value] : [setting.min, setting.max];
  const [top, bottom] = [levelOf(height, range, high), levelOf(height, range, low)];
  context.globalAlpha = 0.5;
  context.fillRect(x, top, Math.max(1, end - x), Math.max(2, bottom - top));
  context.globalAlpha = 1;
  context.fillRect(x - POINT_RADIUS / 2, top - POINT_RADIUS / 2, POINT_RADIUS, bottom - top + POINT_RADIUS);
}

export function drawSettings(surface: Surface, palette: Palette, view: View, settings: readonly Setting[], range: SettingRange, color: string, steps: number): void {
  surface.clear(palette.panel);
  drawTimeLines(surface, view, palette);
  const { context, width, height } = surface;
  if (range[0] < 0) {
    context.fillStyle = palette.beat;
    context.fillRect(0, levelOf(height, range, 0), width, 1);
  }
  const shown = settings.filter(({ name }) => name === view.setting).sort((a, b) => a.at - b.at);
  shown.forEach((setting, index) => {
    context.fillStyle = setting.at === view.cursor_at ? palette.choice : color;
    drawPoint(surface, view, setting, range, shown[index + 1]?.at ?? Math.max(steps, setting.at));
  });
}

const CLOSEST_LABELS = 44;

export function drawRuler(surface: Surface, palette: Palette, view: View): void {
  const context = surface.clear(palette.panel);
  const bar = STEPS_PER_BEAT * view.beats;
  let every = bar;
  while (every * view.step_width < CLOSEST_LABELS) every *= 2;
  context.font = "12px system-ui, sans-serif";
  context.textBaseline = "middle";
  for (let at = Math.floor(view.left / every) * every, x = xOf(view, at); x < surface.width; at += every, x = xOf(view, at)) {
    context.fillStyle = palette.bar;
    context.fillRect(Math.round(x), 0, 1, surface.height);
    context.fillStyle = palette.ink;
    context.fillText(String(at / bar + 1), x + 4, surface.height / 2);
  }
}

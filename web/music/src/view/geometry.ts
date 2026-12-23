import type { Note } from "../engine/contract.ts";
import { KEYS } from "../engine/contract.ts";
import type { View } from "./view.ts";

type Window = Pick<View, "left" | "top" | "step_width" | "key_height">;

export const xOf = (view: Window, at: number): number => (at - view.left) * view.step_width;
export const atOf = (view: Window, x: number): number => Math.max(0, view.left + x / view.step_width);
export const yOf = (view: Window, key: number): number => (view.top - key - 1) * view.key_height;
export const keyOf = (view: Window, y: number): number => Math.min(KEYS - 1, Math.max(0, Math.ceil(view.top - y / view.key_height) - 1));

const ROWS_AROUND = 2;

export function revealed(view: Window & Pick<View, "grid">, { width, height }: { width: number; height: number }, at: number, key: number): Pick<View, "left" | "top"> {
  const [steps, rows] = [width / view.step_width, height / view.key_height];
  const isShown = at >= view.left && at + Math.min(view.grid, steps) <= view.left + steps;
  const around = Math.min(ROWS_AROUND, Math.max(0, (rows - 1) / 2));
  const highest = key + 1 > view.top ? key + 1 + around : view.top;
  const top = key < view.top - rows ? key + rows - around : highest;
  return { left: isShown ? view.left : Math.max(0, at - steps / 4), top: Math.max(Math.min(KEYS, rows), Math.min(KEYS, top)) };
}

const SHORTEST_NOTE_WIDTH = 3;
export const widthOf = (view: Window, { length }: Pick<Note, "length">): number => Math.max(SHORTEST_NOTE_WIDTH, length * view.step_width);

export function firstReaching(notes: readonly Note[], at: number, longest: number): number {
  let [low, high] = [0, notes.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((notes[middle]?.at ?? 0) + longest < at) low = middle + 1;
    else high = middle;
  }
  return low;
}

export type Hit = { readonly note: Note; readonly end: boolean };
const END_WIDTH = 6;

export function hitNote(view: Window, notes: readonly Note[], x: number, y: number): Hit | null {
  const key = keyOf(view, y);
  for (let index = notes.length - 1; index >= 0; index -= 1) {
    const note = notes[index];
    if (!note || note.key !== key) continue;
    const start = xOf(view, note.at);
    const width = widthOf(view, note);
    if (x < start || x > start + width) continue;
    return { note, end: x > start + width - Math.min(END_WIDTH, width / 3) };
  }
  return null;
}

export function centeredTop(notes: readonly Note[], view: Window, height: number): number {
  const keys = notes.map(({ key }) => key);
  const middle = keys.length > 0 ? (Math.max(...keys) + Math.min(...keys) + 1) / 2 : 60;
  const shown = height / view.key_height;
  return Math.min(KEYS, Math.max(Math.min(KEYS, shown), middle + shown / 2));
}

export function shownKeys(view: Window, height: number): { low: number; high: number } {
  return { low: keyOf(view, height), high: keyOf(view, 0) };
}

export function scrollLimits(view: Window, size: { width: number; height: number }, steps: number): { left: number; bottom: number } {
  const shown = size.width / view.step_width;
  return { left: Math.max(0, steps + shown / 2 - shown), bottom: Math.min(KEYS, size.height / view.key_height) };
}

import { STEPS_PER_BEAT } from "../engine/contract.ts";
import { xOf } from "../view/geometry.ts";
import type { View } from "../view/view.ts";
import type { Palette } from "./palette.ts";
import type { Surface } from "./surface.ts";

const CLOSEST_LINES = 7;

type Line = { readonly every: number; readonly color: string };

export function timeLines({ grid, beats, step_width }: View, { bar, beat, step }: Palette): Line[] {
  const wanted: Line[] = [
    { every: grid, color: step },
    { every: STEPS_PER_BEAT, color: beat },
    { every: STEPS_PER_BEAT * beats, color: bar },
  ];
  const shown = wanted.filter(({ every }) => every * step_width >= CLOSEST_LINES);
  if (shown.length > 0) return shown;
  let every = STEPS_PER_BEAT * beats;
  while (every * step_width < CLOSEST_LINES) every *= 4;
  return [{ every, color: bar }];
}

export function drawTimeLines(surface: Surface, view: View, palette: Palette): void {
  const { context, width, height } = surface;
  for (const { every, color } of timeLines(view, palette)) {
    context.fillStyle = color;
    const first = Math.ceil(view.left / every) * every;
    for (let at = first, x = xOf(view, at); x < width; at += every, x = xOf(view, at)) context.fillRect(Math.round(x), 0, 1, height);
  }
}

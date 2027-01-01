import type { Context } from "../actions.ts";
import { setView } from "../actions.ts";
import { clampField } from "../view/view.ts";
import { stretched, zoomed } from "../view/zoom.ts";

const LINE_PIXELS = 16;
const ZOOM_PER_PIXEL = 0.0025;

type Turn = Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey" | "shiftKey" | "altKey">;

export function turnWheel(context: Context, turn: Turn, x: number, y: number, bottom: number): Promise<unknown> {
  const { view } = context.model;
  const unit = turn.deltaMode === 0 ? 1 : LINE_PIXELS;
  const [across, down] = [turn.deltaX * unit, turn.deltaY * unit];
  if (turn.ctrlKey) {
    const factor = Math.exp(-(down || across) * ZOOM_PER_PIXEL);
    return setView(context, turn.altKey ? stretched(view, factor, y) : zoomed(view, factor, x));
  }
  const [right, lower] = turn.shiftKey && across === 0 ? [down, 0] : [across, down];
  return setView(context, {
    left: clampField("left", view.left + right / view.step_width),
    top: Math.max(bottom, clampField("top", view.top - lower / view.key_height)),
  });
}

import type { View } from "./view.ts";
import { clampField } from "./view.ts";

export function zoomed(view: View, factor: number, x: number): Partial<View> {
  const step_width = clampField("step_width", view.step_width * factor);
  return { step_width, left: clampField("left", view.left + x / view.step_width - x / step_width) };
}

export function stretched(view: View, factor: number, y: number): Partial<View> {
  const key_height = clampField("key_height", view.key_height * factor);
  return { key_height, top: clampField("top", view.top - y / view.key_height + y / key_height) };
}

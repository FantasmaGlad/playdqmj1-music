import { shownKeys, yOf } from "../view/geometry.ts";
import { isBlack, keyName } from "../view/time.ts";
import type { View } from "../view/view.ts";
import type { Palette } from "./palette.ts";
import type { Surface } from "./surface.ts";

const BLACK_WIDTH = 0.62;

export function drawKeys(surface: Surface, palette: Palette, view: View, sounding: ReadonlySet<number>, names: readonly string[]): void {
  const { width, height } = surface;
  const context = surface.clear(palette["white-key"]);
  const { low, high } = shownKeys(view, height);
  context.font = "600 11px system-ui, sans-serif";
  context.textBaseline = "middle";
  context.textAlign = "right";
  for (let key = low; key <= high; key += 1) {
    const y = yOf(view, key);
    if (sounding.has(key)) {
      context.fillStyle = palette.playing;
      context.fillRect(0, y, width, view.key_height);
    } else if (isBlack(key)) {
      context.fillStyle = palette["black-key"];
      context.fillRect(0, y, width * BLACK_WIDTH, view.key_height);
    }
    context.fillStyle = palette["key-edge"];
    if (isBlack(key)) context.fillRect(width * BLACK_WIDTH, Math.round(y + view.key_height / 2), width * (1 - BLACK_WIDTH), 1);
    context.fillStyle = palette["key-edge"];
    if (isBlack(key)) context.fillRect(width * BLACK_WIDTH, Math.round(y + view.key_height / 2), width * (1 - BLACK_WIDTH), 1);
    if (key % 12 === 0 || key % 12 === 5) context.fillRect(0, Math.round(y + view.key_height) - 1, width, 1);
  }
  context.fillStyle = palette["key-name"];
  for (let key = Math.ceil(low / 12) * 12; key <= high; key += 12) context.fillText(keyName(key, names), width - 4, yOf(view, key) + view.key_height / 2);
  context.textAlign = "left";
}

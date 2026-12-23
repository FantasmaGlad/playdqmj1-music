import { readFileSync } from "node:fs";
import { join } from "node:path";

export const ICON_FOLDER = join(import.meta.dirname, "icons");
const FORM = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 256 256" fill="currentColor">(<path d="[\d\sA-Za-z.,-]+"\/>)<\/svg>\s*$/;

export function drawingOf(name: string, source: string): string {
  const drawing = FORM.exec(source)?.[1];
  if (drawing === undefined) throw new Error(`the icon ${name} is not one drawing in one color`);
  return drawing;
}

export function icon(name: string, extra = ""): string {
  const drawing = drawingOf(name, readFileSync(join(ICON_FOLDER, `${name}.svg`), "utf8"));
  return `<svg class="icon${extra && ` ${extra}`}" viewBox="0 0 256 256" aria-hidden="true" focusable="false">${drawing}</svg>`;
}

import { readFileSync } from "node:fs";
import { Coverage } from "./coverage.ts";
import { type Font, readFont } from "./font.ts";
import type { Pixels } from "./png.ts";
import { readPng } from "./png.ts";

export type Card = { readonly title: string; readonly lines: readonly string[]; readonly address: string };
type Style = { readonly font: Font; readonly size: number };

export const SIZE = { width: 1280, height: 640 } as const;
export const COLORS = { ground: [0x0b, 0x1f, 0x3a], text: [0xff, 0xff, 0xff] } as const;

const COVER_CENTER = { x: 290, y: 320 };
const TEXT = { left: 560, width: 680, title: 270, line: 354, step: 46, address: 74 };
const [TITLE_SIZE, LINE_SIZE, ADDRESS_SIZE, SMALLEST] = [80, 34, 29, 26];

const file = (path: string): Buffer => readFileSync(new URL(path, import.meta.url));
const COVER = readPng(file("../../docs/cover.png"));
const [REGULAR, BOLD] = [readFont(file("regular.ttf")), readFont(file("bold.ttf"))];

const lengthOf = (text: string, { font, size }: Style): number =>
  ([...text].reduce((sum, character) => sum + font.glyphOf(character).advance, 0) * size) / font.unitsPerEm;

function fitted(text: string, font: Font, largest: number): Style {
  for (let size = largest; size >= SMALLEST; size--) {
    if (lengthOf(text, { font, size }) <= TEXT.width) return { font, size };
  }
  throw new Error(`"${text}" is too long for a share image`);
}

function write(coverage: Coverage, text: string, { font, size }: Style, baseline: number): void {
  const scale = size / font.unitsPerEm;
  let left: number = TEXT.left;
  for (const character of text) {
    const { advance, curves } = font.glyphOf(character);
    const place = ([x, y]: readonly [number, number]) => [left + x * scale, baseline - y * scale] as const;
    for (const [start, control, end] of curves) coverage.add([place(start), place(control), place(end)]);
    left += advance * scale;
  }
}

function lettersOf({ title, lines, address }: Card): Float32Array {
  const coverage = new Coverage(SIZE.width, SIZE.height);
  write(coverage, title, fitted(title, BOLD, TITLE_SIZE), TEXT.title);
  const shared = lines.map((line) => fitted(line, REGULAR, LINE_SIZE)).reduce((small, style) => (style.size < small.size ? style : small));
  for (const [rank, line] of lines.entries()) write(coverage, line, shared, TEXT.line + rank * TEXT.step);
  write(coverage, address, fitted(address, REGULAR, ADDRESS_SIZE), TEXT.line + (lines.length - 1) * TEXT.step + TEXT.address);
  return coverage.values();
}

function mix(data: Uint8Array, at: number, color: ArrayLike<number>, weight: number): void {
  for (let channel = 0; channel < 3; channel++) {
    const under = data[at + channel] ?? 0;
    data[at + channel] = Math.round(under + ((color[channel] ?? 0) - under) * weight);
  }
}

function paste(data: Uint8Array, cover: Pixels): void {
  const [left, top] = [COVER_CENTER.x - (cover.width >> 1), COVER_CENTER.y - (cover.height >> 1)];
  for (let y = 0; y < cover.height; y++) {
    for (let x = 0; x < cover.width; x++) {
      const from = (y * cover.width + x) * cover.channels;
      const color = cover.data.subarray(from, from + 3);
      const weight = cover.channels === 4 ? (cover.data[from + 3] ?? 0) / 255 : 1;
      mix(data, ((top + y) * SIZE.width + left + x) * 3, color, weight);
    }
  }
}

export function drawCard(card: Card): Pixels {
  const { width, height } = SIZE;
  const data = new Uint8Array(width * height * 3);
  for (let at = 0; at < data.length; at += 3) data.set(COLORS.ground, at);
  paste(data, COVER);
  for (const [rank, weight] of lettersOf(card).entries()) {
    if (weight > 0) mix(data, rank * 3, COLORS.text, weight);
  }
  return { width, height, channels: 3, data };
}

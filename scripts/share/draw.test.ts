import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { type Card, COLORS, drawCard, SIZE } from "./card.ts";
import { Coverage } from "./coverage.ts";
import type { Point } from "./font.ts";
import { readPng, samePixels, writePng } from "./png.ts";

const CARD: Card = { title: "PlayDQMJ1", lines: ["Dragon Quest Monsters Joker"], address: "dqmj1.wiki" };
const FIRST_LETTER = 500;
const SMALL = { width: 3, height: 2, channels: 3, data: Uint8Array.from({ length: 18 }, (_, rank) => rank * 14) } as const;

const luminance = (color: readonly number[]): number => {
  const [red = 0, green = 0, blue = 0] = color.map((part) => part / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
const chunk = (name: string, content: Buffer): Buffer => {
  const body = Buffer.concat([Buffer.from(name, "latin1"), content]);
  const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  size.writeUInt32BE(content.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
};
const pngOf = ({ width = 1, height = 1, depth = 8, kind = 2, interlaced = 0, lines = [0, 10, 20, 30] }): Buffer => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([depth, kind, 0, 0, interlaced], 8);
  return Buffer.concat([writePng(SMALL).subarray(0, 8), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.from(lines)))]);
};
const inked = (card: Card, top = 0, bottom: number = SIZE.height): number => {
  const { data } = drawCard(card);
  let count = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = FIRST_LETTER; x < SIZE.width; x++) if (data[(y * SIZE.width + x) * 3] === COLORS.text[0]) count++;
  }
  return count;
};

test("the text stands out from the ground", () => {
  const contrast = (luminance(COLORS.text) + 0.05) / (luminance(COLORS.ground) + 0.05);
  assert.ok(contrast >= 4.5, String(contrast));
});

test("a card is drawn the same way twice, and each of its texts is on it", () => {
  assert.ok(samePixels(drawCard(CARD), drawCard(CARD)));
  const whole = inked(CARD);
  for (const part of [{ title: "" }, { lines: [""] }, { address: "" }]) assert.ok(inked({ ...CARD, ...part }) < whole, JSON.stringify(part));
});

test("two images that differ by their size, their kind or one value are not the same", () => {
  const { width, height, data } = SMALL;
  const changed = Uint8Array.from(data, (value, rank) => (rank === 17 ? value + 1 : value));
  assert.ok(samePixels(SMALL, { ...SMALL, data: Uint8Array.from(data) }));
  for (const other of [{ ...SMALL, data: changed }, { ...SMALL, width: height, height: width }, { ...SMALL, height: 3 }, { ...SMALL, channels: 4 as const }]) {
    assert.ok(!samePixels(SMALL, other), JSON.stringify(other));
  }
});

test("the lines of a card share the size of the longest one", () => {
  const first = (second: string): number => inked({ ...CARD, lines: ["Dragon Quest", second] }, 320, 364);
  const [beside, under] = [first("Joker"), first("Dragon Quest Monsters Joker Dragon Quest")];
  assert.ok(under < beside, `${under} ${beside}`);
});

test("a shape covers its own area, whatever its slope and its direction", () => {
  const areaOf = (corners: readonly Point[]): number => {
    const coverage = new Coverage(40, 40);
    corners.forEach((corner, rank) => {
      const next = corners[(rank + 1) % corners.length] ?? corner;
      coverage.add([corner, [(corner[0] + next[0]) / 2, (corner[1] + next[1]) / 2], next]);
    });
    return coverage.values().reduce((sum, value) => sum + value, 0);
  };
  const corners: Point[] = [[3.25, 4.5], [30.75, 9.25], [24.5, 33.125], [6, 21.375]];
  const exact = corners.reduce((sum, [x, y], rank) => sum + (x * (corners[(rank + 1) % 4]?.[1] ?? 0) - y * (corners[(rank + 1) % 4]?.[0] ?? 0)) / 2, 0);
  for (const shape of [corners, corners.toReversed()]) assert.ok(Math.abs(areaOf(shape) - exact) < 0.01, `${areaOf(shape)} ${exact}`);
  for (const outside of [[41, 9], [-1, 9], [9, 41], [9, -1]] as Point[]) assert.throws(() => areaOf([[3, 3], [9, 4], outside]), /leaves the image/, String(outside));
  assert.ok(areaOf([[0, 0], [39, 0], [39, 40]]) > 0);
});

test("a text too long and a letter that the font lacks are refused by name", () => {
  assert.throws(() => drawCard({ ...CARD, lines: ["Dragon Quest Monsters Joker ".repeat(3)] }), /too long for a share image/);
  assert.throws(() => drawCard({ ...CARD, title: "Пример" }), /no glyph for "П"/);
});

test("an image is read back as it was written, and a damaged one is refused", () => {
  const file = writePng(SMALL);
  assert.deepEqual(readPng(file), SMALL);
  const altered = Buffer.from(file);
  altered.writeUInt8(altered.readUInt8(45) ^ 1, 45);
  assert.throws(() => readPng(altered), /damaged/);
  assert.throws(() => readPng(file.subarray(8)), /not a PNG file/);
  assert.throws(() => readPng(file.subarray(0, 40)), /damaged|range/);
  assert.throws(() => readPng(writePng({ ...SMALL, height: 1 }).subarray(0, 33)), /pixels|end of file/);
});

test("each kind of PNG file that is not read is refused by its name", () => {
  assert.deepEqual([...readPng(pngOf({})).data], [10, 20, 30]);
  assert.throws(() => readPng(Buffer.concat([pngOf({}).subarray(0, 8), chunk("IDAT", Buffer.alloc(0))])), /has no header/);
  for (const other of [{ depth: 16 }, { kind: 3 }, { interlaced: 1 }]) assert.throws(() => readPng(pngOf(other)), /only a PNG file of 8 bits/, JSON.stringify(other));
  for (const other of [{ width: 0 }, { height: 0 }, { width: 4097, height: 4096 }]) assert.throws(() => readPng(pngOf(other)), /is refused/, JSON.stringify(other));
  assert.throws(() => readPng(pngOf({ height: 2 })), /too few pixels/);
  assert.throws(() => readPng(pngOf({ lines: [5, 10, 20, 30] })), /the filter 5/);
});

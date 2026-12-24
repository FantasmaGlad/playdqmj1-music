export type Point = readonly [x: number, y: number];
export type Curve = readonly [start: Point, control: Point, end: Point];
export type Glyph = { readonly advance: number; readonly curves: readonly Curve[] };
export type Font = { readonly unitsPerEm: number; readonly glyphOf: (character: string) => Glyph };

const [ON_CURVE, SHORT_X, SHORT_Y, REPEATED, SAME_X, SAME_Y] = [1, 2, 4, 8, 16, 32];
const TABLE_ENTRY_BYTES = 16;
const SEGMENTED_MAP = 4;

type Tables = (name: string) => Buffer;
type Knot = { readonly point: Point; readonly on: boolean };

function tablesOf(file: Buffer): Tables {
  const count = file.readUInt16BE(4);
  const entries = Array.from({ length: count }, (_, rank) => file.subarray(12 + rank * TABLE_ENTRY_BYTES, 28 + rank * TABLE_ENTRY_BYTES));
  const found = new Map(entries.map((entry) => {
    const start = entry.readUInt32BE(8);
    return [entry.toString("latin1", 0, 4), file.subarray(start, start + entry.readUInt32BE(12))];
  }));
  return (name) => {
    const table = found.get(name);
    if (table === undefined) throw new Error(`the font has no table ${name}`);
    return table;
  };
}

function segmentsOf(cmap: Buffer): Buffer {
  for (let rank = 0; rank < cmap.readUInt16BE(2); rank++) {
    const table = cmap.subarray(cmap.readUInt32BE(8 + rank * 8));
    if (table.readUInt16BE(0) === SEGMENTED_MAP) return table;
  }
  throw new Error("the font has no character map of format 4");
}

function rankIn(segments: Buffer, code: number): number {
  const size = segments.readUInt16BE(6);
  for (let at = 14; at < 14 + size; at += 2) {
    if (segments.readUInt16BE(at) < code) continue;
    const start = segments.readUInt16BE(at + size + 2);
    if (start > code) return 0;
    const delta = segments.readUInt16BE(at + 2 * size + 2);
    const offsetAt = at + 3 * size + 2;
    const offset = segments.readUInt16BE(offsetAt);
    if (offset === 0) return (code + delta) & 0xffff;
    const rank = segments.readUInt16BE(offsetAt + offset + 2 * (code - start));
    return rank === 0 ? 0 : (rank + delta) & 0xffff;
  }
  return 0;
}

function flagsOf(glyph: Buffer, start: number, count: number): { flags: number[]; next: number } {
  const flags: number[] = [];
  let next = start;
  while (flags.length < count) {
    const flag = glyph.readUInt8(next++);
    const copies = flag & REPEATED ? glyph.readUInt8(next++) : 0;
    for (let copy = 0; copy <= copies; copy++) flags.push(flag);
  }
  return { flags, next };
}

function coordinates(glyph: Buffer, start: number, flags: readonly number[], short: number, same: number): { values: number[]; next: number } {
  let [next, value] = [start, 0];
  const values = flags.map((flag) => {
    if (flag & short) value += flag & same ? glyph.readUInt8(next++) : -glyph.readUInt8(next++);
    else if (!(flag & same)) {
      value += glyph.readInt16BE(next);
      next += 2;
    }
    return value;
  });
  return { values, next };
}

const middle = ([ax, ay]: Point, [bx, by]: Point): Point => [(ax + bx) / 2, (ay + by) / 2];

function curvesOf(contour: readonly Knot[]): Curve[] {
  const knots = contour.flatMap((knot, rank) => {
    const next = contour[(rank + 1) % contour.length] ?? knot;
    return knot.on === next.on ? [knot, { point: middle(knot.point, next.point), on: !knot.on }] : [knot];
  });
  const first = knots.findIndex(({ on }) => on);
  const turned = [...knots.slice(first), ...knots.slice(0, first + 1)].map(({ point }) => point);
  const curves: Curve[] = [];
  for (let rank = 0; rank < turned.length; rank += 2) {
    const [start, control, end] = turned.slice(rank, rank + 3);
    if (start && control && end) curves.push([start, control, end]);
  }
  return curves;
}

function outline(glyph: Buffer): Curve[] {
  if (glyph.length === 0) return [];
  const contours = glyph.readInt16BE(0);
  if (contours < 0) throw new Error("a glyph made of other glyphs is not read");
  const ends = Array.from({ length: contours }, (_, rank) => glyph.readUInt16BE(10 + 2 * rank));
  const hints = 10 + 2 * contours;
  const { flags, next } = flagsOf(glyph, hints + 2 + glyph.readUInt16BE(hints), (ends.at(-1) ?? -1) + 1);
  const across = coordinates(glyph, next, flags, SHORT_X, SAME_X);
  const up = coordinates(glyph, across.next, flags, SHORT_Y, SAME_Y);
  const knots = flags.map((flag, rank): Knot => ({ point: [across.values[rank] ?? 0, up.values[rank] ?? 0], on: (flag & ON_CURVE) !== 0 }));
  return ends.flatMap((end, rank) => curvesOf(knots.slice((ends[rank - 1] ?? -1) + 1, end + 1)));
}

export function readFont(file: Buffer): Font {
  const table = tablesOf(file);
  const [head, loca, glyf, hmtx, segments] = [table("head"), table("loca"), table("glyf"), table("hmtx"), segmentsOf(table("cmap"))];
  const long = head.readInt16BE(50) === 1;
  const offset = (rank: number): number => (long ? loca.readUInt32BE(4 * rank) : 2 * loca.readUInt16BE(2 * rank));
  const measured = table("hhea").readUInt16BE(34);
  return {
    unitsPerEm: head.readUInt16BE(18),
    glyphOf: (character) => {
      const rank = rankIn(segments, character.codePointAt(0) ?? 0);
      if (rank === 0) throw new Error(`the font has no glyph for "${character}", add it to subset.py`);
      return {
        advance: hmtx.readUInt16BE(4 * Math.min(rank, measured - 1)),
        curves: outline(glyf.subarray(offset(rank), offset(rank + 1))),
      };
    },
  };
}

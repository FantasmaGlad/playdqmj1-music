import { crc32, deflateSync, inflateSync } from "node:zlib";

export type Pixels = { readonly width: number; readonly height: number; readonly channels: 3 | 4; readonly data: Uint8Array };

export const samePixels = (one: Pixels, other: Pixels): boolean =>
  one.width === other.width && one.height === other.height && one.channels === other.channels && Buffer.compare(one.data, other.data) === 0;

const SIGNATURE = Buffer.from("\x89PNG\r\n\x1a\n", "latin1");
const CHANNELS_OF: Readonly<Record<number, 3 | 4>> = { 2: 3, 6: 4 };
const KIND_OF = { 3: 2, 4: 6 } as const;
const DEPTH = 8;
const MOST_PIXELS = 4096 * 4096;
const FILTERS = [0, 1, 2, 3, 4] as const;

type Header = Omit<Pixels, "data">;

function paeth(left: number, up: number, corner: number): number {
  const guess = left + up - corner;
  const [toLeft, toUp, toCorner] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
  if (toLeft <= toUp && toLeft <= toCorner) return left;
  return toUp <= toCorner ? up : corner;
}

function predicted(filter: number, left: number, up: number, corner: number): number {
  switch (filter) {
    case 0: return 0;
    case 1: return left;
    case 2: return up;
    case 3: return (left + up) >> 1;
    case 4: return paeth(left, up, corner);
    default: throw new Error(`a PNG line has the filter ${filter}`);
  }
}

function chunks(file: Buffer): Map<string, Buffer> {
  if (!file.subarray(0, SIGNATURE.length).equals(SIGNATURE)) throw new Error("not a PNG file");
  const found = new Map<string, Buffer>();
  for (let start = SIGNATURE.length; start < file.length; ) {
    const size = file.readUInt32BE(start);
    const body = file.subarray(start + 4, start + 8 + size);
    if (body.length !== size + 4 || file.readUInt32BE(start + 8 + size) !== crc32(body)) throw new Error("a PNG chunk is damaged");
    const name = body.toString("latin1", 0, 4);
    found.set(name, Buffer.concat([found.get(name) ?? Buffer.alloc(0), body.subarray(4)]));
    start += size + 12;
  }
  return found;
}

function headerOf(file: ReadonlyMap<string, Buffer>): Header {
  const header = file.get("IHDR");
  if (header?.length !== 13) throw new Error("a PNG file has no header");
  const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)];
  const channels = CHANNELS_OF[header.readUInt8(9)];
  if (header.readUInt8(8) !== DEPTH || channels === undefined || header.readUInt8(12) !== 0) {
    throw new Error("only a PNG file of 8 bits per channel, in color and not interlaced, is read");
  }
  if (width === 0 || height === 0 || width * height > MOST_PIXELS) throw new Error(`a PNG file of ${width} by ${height} is refused`);
  return { width, height, channels };
}

export function readPng(file: Buffer): Pixels {
  const parts = chunks(file);
  const { width, height, channels } = headerOf(parts);
  const line = width * channels;
  const packed = inflateSync(parts.get("IDAT") ?? Buffer.alloc(0), { maxOutputLength: height * (line + 1) });
  if (packed.length !== height * (line + 1)) throw new Error("a PNG file has too few pixels");
  const data = new Uint8Array(height * line);
  for (let y = 0; y < height; y++) {
    const filter = packed[y * (line + 1)] ?? 0;
    for (let x = 0; x < line; x++) {
      const at = y * line + x;
      const left = x < channels ? 0 : (data[at - channels] ?? 0);
      const up = data[at - line] ?? 0;
      const corner = x < channels ? 0 : (data[at - line - channels] ?? 0);
      data[at] = (packed[y * (line + 1) + 1 + x] ?? 0) + predicted(filter, left, up, corner);
    }
  }
  return { width, height, channels, data };
}

function filtered({ data, width, channels }: Pixels, y: number, filter: number): Uint8Array {
  const line = width * channels;
  const result = new Uint8Array(line + 1);
  result[0] = filter;
  for (let x = 0; x < line; x++) {
    const at = y * line + x;
    const left = x < channels ? 0 : (data[at - channels] ?? 0);
    const corner = x < channels ? 0 : (data[at - line - channels] ?? 0);
    result[x + 1] = (data[at] ?? 0) - predicted(filter, left, data[at - line] ?? 0, corner);
  }
  return result;
}

const roughness = (line: Uint8Array): number => line.subarray(1).reduce((sum, byte) => sum + Math.min(byte, 256 - byte), 0);

function smoothest(pixels: Pixels, y: number): Uint8Array {
  const lines = FILTERS.map((filter) => filtered(pixels, y, filter));
  return lines.reduce((best, line) => (roughness(line) < roughness(best) ? line : best));
}

function chunk(name: string, content: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(name, "latin1"), content]);
  const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  size.writeUInt32BE(content.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
}

export function writePng(pixels: Pixels): Buffer {
  const { width, height, channels } = pixels;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(DEPTH, 8);
  header.writeUInt8(KIND_OF[channels], 9);
  const lines = Array.from({ length: height }, (_, y) => smoothest(pixels, y));
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(lines), { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

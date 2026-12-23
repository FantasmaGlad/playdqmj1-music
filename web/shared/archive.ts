import { dirname } from "node:path";
import { constants, zstdCompressSync } from "node:zlib";

export type PackagedFile = { readonly name: string; readonly data: Buffer };

type Kind = { readonly type: string; readonly mode: number };

const BLOCK_BYTES = 512;
const NAME_BYTES = 100;
const NAME = /^[!-~]+$/;
const CHECKSUM_OFFSET = 148;
const FILE: Kind = { type: "0", mode: 0o644 };
const DIRECTORY: Kind = { type: "5", mode: 0o755 };
const ZSTD_LEVEL = 19;

function octal(value: number, width: number): string {
  const digits = value.toString(8);
  if (digits.length >= width) throw new Error(`${value} does not fit a tar field of ${width} bytes`);
  return `${digits.padStart(width - 1, "0")}\0`;
}

function header(name: string, { type, mode }: Kind, size: number, date: number): Buffer {
  if (!NAME.test(name)) throw new Error(`${name} holds a character outside printable ASCII`);
  if (name.length > NAME_BYTES) throw new Error(`${name} is longer than ${NAME_BYTES} bytes`);
  const fields = [
    name.padEnd(NAME_BYTES, "\0"),
    octal(mode, 8),
    octal(0, 8),
    octal(0, 8),
    octal(size, 12),
    octal(date, 12),
    " ".repeat(8),
    type,
    "\0".repeat(NAME_BYTES),
    "ustar\0",
    "00",
  ];
  const block = Buffer.alloc(BLOCK_BYTES);
  block.write(fields.join(""), "latin1");
  const sum = block.reduce((total, byte) => total + byte, 0);
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, CHECKSUM_OFFSET);
  return block;
}

function parents(files: readonly PackagedFile[]): string[] {
  const found = new Set<string>();
  for (const { name } of files) {
    for (let folder = dirname(name); folder !== "."; folder = dirname(folder)) found.add(`${folder}/`);
  }
  return [...found];
}

export function tarball(files: readonly PackagedFile[], date: number): Buffer {
  const folders = parents(files).map((name) => ({ name, data: Buffer.alloc(0), kind: DIRECTORY }));
  const entries = [...folders, ...files.map((file) => ({ ...file, kind: FILE }))].sort((a, b) => (a.name < b.name ? -1 : 1));
  const blocks = entries.flatMap(({ name, data, kind }) => [
    header(name, kind, data.length, date), data, Buffer.alloc(-data.length & (BLOCK_BYTES - 1)),
  ]);
  return zstdCompressSync(Buffer.concat([...blocks, Buffer.alloc(2 * BLOCK_BYTES)]), {
    params: { [constants.ZSTD_c_compressionLevel]: ZSTD_LEVEL, [constants.ZSTD_c_checksumFlag]: 1 },
  });
}

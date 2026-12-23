import { createHash } from "node:crypto";

const HEADER_BYTES = 0x200;
const GAME_CODE = "AJRP";
const NO_ARCHIVE = 0xffff;

function crc16(bytes: Buffer): number {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
  }
  return crc;
}

function u16(...values: number[]): Buffer {
  const out = Buffer.alloc(values.length * 2);
  values.forEach((value, index) => out.writeUInt16LE(value, index * 2));
  return out;
}

function u32(...values: number[]): Buffer {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => out.writeUInt32LE(value, index * 4));
  return out;
}

function nitroFile(magic: string, body: Buffer): Buffer {
  const block = Buffer.concat([Buffer.from("DATA"), u32(8 + body.length), body]);
  return Buffer.concat([Buffer.from(magic), u16(0xfeff, 0x0100), u32(16 + block.length), u16(16, 1), block]);
}

function sequence(length: number): Buffer {
  const notes = Array.from({ length }, (_, index) => [48 + (index % 24), 100, 24]).flat();
  return nitroFile("SSEQ", Buffer.concat([u32(28), Buffer.from([0x81, 0, ...notes, 0xff])]));
}

function bank(): Buffer {
  const patchOffset = 16 + 44 + 4;
  const entry = Buffer.from([2, patchOffset & 0xff, patchOffset >> 8, 0]);
  const patch = Buffer.concat([u16(3, 0), Buffer.from([60, 127, 127, 127, 127, 64])]);
  return nitroFile("SBNK", Buffer.concat([Buffer.alloc(32), u32(1), entry, patch]));
}

function soundInfo(): Buffer {
  const lists = 40;
  const sequences = Buffer.concat([u32(1, lists + 8), u16(0, 0, 0), Buffer.from([127, 64, 64, 0])]);
  const bankList = lists + sequences.length;
  const banks = Buffer.concat([u32(1, bankList + 8), u16(1, 0, NO_ARCHIVE, NO_ARCHIVE, NO_ARCHIVE, NO_ARCHIVE)]);
  const pointers = u32(lists, 0, bankList, 0, 0, 0, 0, 0);
  return Buffer.concat([Buffer.from("INFO"), u32(bankList + banks.length), pointers, sequences, banks]);
}

function soundArchive(notes: number): Buffer {
  const info = soundInfo();
  const files = [sequence(notes), bank()];
  const infoAt = 0x40;
  const fatAt = infoAt + info.length;
  const fatSize = 12 + files.length * 16;
  let at = fatAt + fatSize;
  const entries = files.map((file) => {
    const entry = u32(at, file.length, 0, 0);
    at += file.length;
    return entry;
  });
  const fat = Buffer.concat([Buffer.from("FAT "), u32(fatSize, files.length), ...entries]);
  const blocks = u32(0, 0, infoAt, info.length, fatAt, fatSize, 0, 0);
  const header = Buffer.concat([Buffer.from("SDAT"), u16(0xfeff, 0x0100), u32(at), u16(0x40, 3), blocks, Buffer.alloc(16)]);
  return Buffer.concat([header, info, fat, ...files]);
}

function nameTable(names: readonly string[]): Buffer {
  const listing = names.map((name) => Buffer.concat([Buffer.from([name.length]), Buffer.from(name)]));
  return Buffer.concat([u32(8), u16(0, 1), ...listing, Buffer.from([0])]);
}

type Tables = { nameSize: number; allocationAt: number; allocationSize: number; total: number };

function header({ nameSize, allocationAt, allocationSize, total }: Tables): Buffer {
  const out = Buffer.alloc(HEADER_BYTES);
  out.write("SYNTHETIC", 0);
  out.write(GAME_CODE, 0x0c);
  out.write("GD", 0x10);
  u32(HEADER_BYTES, nameSize, allocationAt, allocationSize).copy(out, 0x40);
  u32(total, HEADER_BYTES).copy(out, 0x80);
  u16(crc16(out.subarray(0xc0, 0x15c))).copy(out, 0x15c);
  u16(crc16(out.subarray(0, 0x15e))).copy(out, 0x15e);
  return out;
}

export function syntheticRom(fillerBytes = 1 << 20, notes = 160): Buffer {
  const files = [["sound_data.sdat", soundArchive(notes)], ["filler.bin", Buffer.alloc(fillerBytes, 1)]] as const;
  const names = nameTable(files.map(([name]) => name));
  const allocationAt = HEADER_BYTES + names.length;
  const allocationSize = files.length * 8;
  let at = allocationAt + allocationSize;
  const allocation = files.map(([, data]) => {
    const range = u32(at, at + data.length);
    at += data.length;
    return range;
  });
  const top = header({ nameSize: names.length, allocationAt, allocationSize, total: at });
  return Buffer.concat([top, names, ...allocation, ...files.map(([, data]) => data)]);
}

export const recordName = (rom: Buffer): string => `dqmj1-rom-${rom.length}-${createHash("sha256").update(rom).digest("hex")}.nds`;

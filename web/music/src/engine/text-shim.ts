const REPLACEMENT = 0xfffd;
const MIN_POINT = [0, 0x80, 0x800, 0x10000];

function continuation(bytes: Uint8Array, start: number, count: number): number | null {
  let value = 0;
  for (let i = 1; i <= count; i += 1) {
    const byte = bytes[start + i];
    if (byte === undefined || (byte & 0xc0) !== 0x80) return null;
    value = (value << 6) | (byte & 0x3f);
  }
  return value;
}

export function decodeUtf8(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const lead = bytes[i] ?? 0;
    const count = lead < 0x80 ? 0 : lead >= 0xf0 && lead < 0xf5 ? 3 : lead >= 0xe0 && lead < 0xf0 ? 2 : lead >= 0xc2 && lead < 0xe0 ? 1 : -1;
    const tail = count > 0 ? continuation(bytes, i, count) : 0;
    if (count < 0 || tail === null) {
      out += String.fromCodePoint(REPLACEMENT);
      i += 1;
      continue;
    }
    const head = count === 0 ? lead : lead & (0x3f >> count);
    const point = count === 0 ? lead : (head << (6 * count)) | tail;
    const valid = point >= (MIN_POINT[count] ?? 0) && point <= 0x10ffff && (point < 0xd800 || point > 0xdfff);
    out += String.fromCodePoint(valid ? point : REPLACEMENT);
    i += valid ? count + 1 : 1;
  }
  return out;
}

class Utf8Decoder {
  decode(input?: ArrayBuffer | ArrayBufferView): string {
    if (input === undefined) return "";
    const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    return decodeUtf8(bytes);
  }
}

const scope = globalThis as { TextDecoder?: unknown };
scope.TextDecoder ??= Utf8Decoder;

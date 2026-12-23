import { MAX_ROM_BYTES } from "./protocol.ts";

export async function readRom(file: Blob): Promise<Uint8Array<ArrayBuffer>> {
  if (file.size === 0 || file.size > MAX_ROM_BYTES) throw new Error(`a ROM of ${file.size} bytes is outside 1..${MAX_ROM_BYTES}`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length !== file.size) throw new Error(`read ${bytes.length} of ${file.size} bytes`);
  return bytes;
}

export async function digest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

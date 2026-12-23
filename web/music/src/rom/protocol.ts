export const ROM_SLICE_BYTES = 8 << 20;
export const MAX_ROM_BYTES = 512 << 20;

export type RomRecord = { readonly size: number; readonly sha256: string };
export type RomRequest = { readonly id: number } & (
  | { readonly kind: "open_cached" | "discard" }
  | { readonly kind: "keep"; readonly file: Blob }
);
export type RomReply = { readonly id: number } & (
  | { readonly kind: "rom"; readonly bytes: ArrayBuffer }
  | { readonly kind: "empty" | "done" }
  | { readonly kind: "error"; readonly detail: string }
);

const RECORD_NAME = /^dqmj1-rom-(\d{1,9})-([0-9a-f]{64})\.nds$/;

export const recordName = ({ size, sha256 }: RomRecord): string => `dqmj1-rom-${size}-${sha256}.nds`;

export function parseRecordName(name: string): RomRecord | null {
  const [, size, sha256] = RECORD_NAME.exec(name) ?? [];
  return size === undefined || sha256 === undefined ? null : { size: Number(size), sha256 };
}

export function isRomRequest(value: unknown): value is RomRequest {
  if (typeof value !== "object" || value === null) return false;
  const { id, kind, file } = value as { id?: unknown; kind?: unknown; file?: unknown };
  if (!Number.isSafeInteger(id)) return false;
  return kind === "open_cached" || kind === "discard" || (kind === "keep" && file instanceof Blob);
}

export function describe(error: unknown): string {
  if (error instanceof Error) return error.name === "Error" ? error.message : `${error.name}: ${error.message}`;
  return String(error);
}

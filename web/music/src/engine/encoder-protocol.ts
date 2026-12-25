export type SoundSettings = { readonly sampleRate: number; readonly channels: number; readonly bitrate: number; readonly isVariable: boolean };
export type SoundBlock = { readonly settings: SoundSettings | null; readonly samples: Float32Array<ArrayBuffer>; readonly isLast: boolean };
export type SoundPart = { readonly head: Uint8Array<ArrayBuffer>; readonly sound: Uint8Array<ArrayBuffer> };
export type EncoderReply = SoundPart | { readonly failure: string };

export function isSoundBlock(data: unknown): data is SoundBlock {
  if (typeof data !== "object" || data === null) return false;
  const { samples, isLast, settings } = data as Partial<SoundBlock>;
  return samples instanceof Float32Array && typeof isLast === "boolean" && typeof settings === "object";
}

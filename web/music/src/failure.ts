import type { Text } from "../locales/text.ts";
import { fill } from "../locales/text.ts";
import { SoundFailure } from "./engine/audio.ts";
import { RequestError } from "./engine/contract.ts";
import { describe } from "./rom/protocol.ts";

export function errorText(text: Text, error: unknown): string {
  if (error instanceof SoundFailure) return fill(text.sound_failed, { cause: error.message });
  const known = error instanceof RequestError && error.reason !== null && Object.hasOwn(text.errors, error.reason);
  return fill(known ? text.errors[error.reason as keyof Text["errors"]] : text.errors.other, { cause: describe(error) });
}

export function exportFailure({ errors, export: { failed } }: Text, reason = ""): string {
  return fill(failed, { cause: Object.hasOwn(errors, reason) ? errors[reason as keyof Text["errors"]] : reason });
}

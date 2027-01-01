import type { NewNote, Note } from "../engine/contract.ts";
import { KEYS } from "../engine/contract.ts";

export type NoteChange = Pick<Note, "id"> & Partial<NewNote>;

export function moved(notes: readonly Note[], steps: number, keys: number): NoteChange[] {
  const first = Math.min(...notes.map(({ at }) => at));
  const low = Math.min(...notes.map(({ key }) => key));
  const high = Math.max(...notes.map(({ key }) => key));
  const right = Math.max(steps, -first);
  const up = Math.min(Math.max(keys, -low), KEYS - 1 - high);
  return notes.map(({ id, at, key }) => ({ id, at: at + right, key: key + up }));
}

export const resized = (notes: readonly Note[], steps: number): NoteChange[] =>
  notes.map(({ id, length }) => ({ id, length: Math.max(1, length + steps) }));

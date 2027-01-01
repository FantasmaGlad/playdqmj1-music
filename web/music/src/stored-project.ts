import type { Opening } from "./view/model.ts";

export type StoredProject = {
  readonly title: string;
  readonly file: string;
  readonly unsaved: boolean;
  readonly opening: Opening;
  readonly changed: number;
};

type Label = Omit<StoredProject, "file">;
export type Entry = { readonly id: string; readonly label: Label | null };

export function labelOf(value: unknown): Label | null {
  if (typeof value !== "object" || value === null) return null;
  const { title, unsaved, opening, changed } = value as Partial<Label>;
  const known = typeof title === "string" && typeof unsaved === "boolean" && Number.isFinite(changed);
  return known && Number.isSafeInteger(opening?.lost) && ["new", "game", "file"].includes(opening?.from ?? "") ? (value as Label) : null;
}

export const projectOf = (value: unknown): StoredProject | null =>
  labelOf(value) && typeof (value as Partial<StoredProject>).file === "string" ? (value as StoredProject) : null;

export const byInterest = (last: string | null) => (a: Entry, b: Entry): number =>
  Number(b.id === last) - Number(a.id === last) ||
  Number(b.label?.unsaved ?? false) - Number(a.label?.unsaved ?? false) ||
  (b.label?.changed ?? 0) - (a.label?.changed ?? 0);

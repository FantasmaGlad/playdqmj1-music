import type { Context } from "../actions.ts";
import { addNotes, setView } from "../actions.ts";
import type { NewNote, Note } from "../engine/contract.ts";
import type { Hit } from "../view/geometry.ts";
import { atOf, hitNote, keyOf } from "../view/geometry.ts";
import type { Draft } from "../view/model.ts";
import { NO_DRAFT } from "../view/model.ts";
import { moved, resized } from "../view/note-changes.ts";
import { snapDown, snapNear } from "../view/time.ts";
import type { Gesture, Point } from "./drag.ts";
import type { Preview } from "./preview.ts";

export type GridHands = { readonly context: Context; readonly preview: Preview; readonly run: (work: Promise<unknown>) => void };

const HAND = "pointer";
const RIGHT = 2;
const MIDDLE = 1;
const LONGEST_NOTE = 0xffff;

const gridOf = ({ context }: GridHands, { alt }: Point): number => (alt ? 1 : context.model.view.grid);
const changed = (before: readonly Note[], after: readonly Note[]): boolean =>
  after.some((note, index) => note.at !== before[index]?.at || note.key !== before[index]?.key || note.length !== before[index]?.length);

function merge(notes: readonly Note[], changes: readonly (Pick<Note, "id"> & Partial<NewNote>)[]): Note[] {
  return notes.map((note, index) => ({ ...note, ...changes[index] }));
}

function finish(hands: GridHands): void {
  hands.preview.release(HAND);
  hands.context.model.setDraft(NO_DRAFT);
}

function editing(hands: GridHands, notes: readonly Note[], grabbed: Note, change: (point: Point) => Note[]): Gesture {
  const { model } = hands.context;
  const hidden = new Set(notes.map(({ id }) => id));
  let after: readonly Note[] = notes;
  return {
    move(point) {
      after = change(point);
      model.setDraft({ added: after, hidden, frame: null });
      const held = after.find(({ id }) => id === grabbed.id);
      if (held) hands.preview.press(HAND, held.key, held.velocity);
    },
    end() {
      const { track } = model;
      if (track && changed(notes, after)) {
        const changes = after.map(({ id, at, key, length }) => ({ id, at, key, length }));
        hands.run(hands.context.api.request({ method: "note.update", params: { track: track.id, notes: changes } }));
      }
      finish(hands);
    },
    cancel: () => finish(hands),
  };
}

function grab(hands: GridHands, { note, end }: Hit, start: Point): Gesture {
  const { context } = hands;
  const { model } = context;
  const { selection } = model.view;
  const chosen = selection.includes(note.id) ? (start.shift ? selection.filter((id) => id !== note.id) : selection) : start.shift ? [...selection, note.id] : [note.id];
  hands.run(setView(context, { selection: chosen, cursor_at: note.at, cursor_key: note.key, velocity: note.velocity }));
  const notes = model.selectedNotes();
  hands.preview.press(HAND, note.key, note.velocity);
  const { view } = model;
  if (end) {
    return editing(hands, notes, note, (point) => {
      const grid = gridOf(hands, point);
      const last = Math.max(note.at + 1, snapNear(atOf(view, point.x), grid));
      return merge(notes, resized(notes, last - note.at - note.length));
    });
  }
  const from = atOf(view, start.x);
  const key = keyOf(view, start.y);
  return editing(hands, notes, note, (point) => {
    const grid = gridOf(hands, point);
    const steps = snapNear(note.at + atOf(view, point.x) - from, grid) - note.at;
    const still = Math.abs(point.x - start.x) < 3;
    return merge(notes, moved(notes, still ? 0 : steps, keyOf(view, point.y) - key));
  });
}

function draw(hands: GridHands, start: Point): Gesture {
  const { context } = hands;
  const { view } = context.model;
  const at = snapDown(atOf(view, start.x), gridOf(hands, start));
  let note: Note = { id: -1, at, key: keyOf(view, start.y), velocity: view.velocity, length: view.grid };
  const show = (): void => {
    context.model.setDraft({ added: [note], hidden: new Set(), frame: null });
    hands.preview.press(HAND, note.key);
  };
  hands.run(setView(context, { cursor_at: at, cursor_key: note.key, selection: [] }));
  show();
  return {
    move(point) {
      const grid = gridOf(hands, point);
      const end = snapDown(atOf(view, point.x), grid) + grid;
      note = { ...note, key: keyOf(view, point.y), length: Math.min(LONGEST_NOTE, Math.max(grid, end - at)) };
      show();
    },
    end() {
      const { key, velocity, length } = note;
      hands.run(addNotes(context, [{ at, key, velocity, length }]));
      finish(hands);
    },
    cancel: () => finish(hands),
  };
}

function frameOf(hands: GridHands, start: Point, point: Point): NonNullable<Draft["frame"]> {
  const { view } = hands.context.model;
  const [from, to] = [atOf(view, start.x), atOf(view, point.x)].sort((a, b) => a - b) as [number, number];
  const [low, high] = [keyOf(view, start.y), keyOf(view, point.y)].sort((a, b) => a - b) as [number, number];
  return { from, to, low, high };
}

function frame(hands: GridHands, start: Point): Gesture {
  const { context } = hands;
  const { model } = context;
  const kept = start.shift ? model.view.selection : [];
  const cursor = { cursor_at: snapDown(atOf(model.view, start.x), gridOf(hands, start)), cursor_key: keyOf(model.view, start.y) };
  hands.run(setView(context, { selection: kept, ...cursor }));
  return {
    move: (point) => model.setDraft({ ...NO_DRAFT, frame: frameOf(hands, start, point) }),
    end(point) {
      const { from, to, low, high } = frameOf(hands, start, point);
      const notes = model.track && to > from ? model.notesOf(model.track.id) : [];
      const inside = notes.filter(({ at, key, length }) => at < to && at + length > from && key >= low && key <= high).map(({ id }) => id);
      hands.run(setView(context, { selection: [...new Set([...kept, ...inside])] }));
      finish(hands);
    },
    cancel: () => finish(hands),
  };
}

function erase(hands: GridHands, start: Point): Gesture {
  const { model, api } = hands.context;
  const hidden = new Set<number>();
  const take = ({ x, y }: Point): void => {
    const hit = model.track && hitNote(model.view, model.notesOf(model.track.id), x, y);
    if (!hit || hidden.has(hit.note.id)) return;
    hidden.add(hit.note.id);
    model.setDraft({ added: [], hidden: new Set(hidden), frame: null });
  };
  take(start);
  return {
    move: take,
    end() {
      const { track, view } = model;
      if (track && hidden.size > 0) {
        hands.run(api.request({ method: "note.remove", params: { track: track.id, ids: [...hidden] } }));
        if (view.selection.some((id) => hidden.has(id))) hands.run(setView({ api }, { selection: view.selection.filter((id) => !hidden.has(id)) }));
      }
      finish(hands);
    },
    cancel: () => finish(hands),
  };
}

export function pan({ context, run }: GridHands, start: Point): Gesture {
  const { left, top, step_width, key_height } = context.model.view;
  const move = ({ x, y }: Point): void => {
    run(setView(context, { left: Math.max(0, left - (x - start.x) / step_width), top: Math.min(128, Math.max(0, top + (y - start.y) / key_height)) }));
  };
  return { move, end: move, cancel: () => undefined };
}

export function startOnGrid(hands: GridHands, point: Point): Gesture | null {
  const { track, view, notesOf } = hands.context.model;
  if (point.button === MIDDLE) return pan(hands, point);
  if (!track) return null;
  if (point.button === RIGHT || view.tool === "erase") return erase(hands, point);
  const hit = hitNote(view, notesOf.call(hands.context.model, track.id), point.x, point.y);
  if (hit) return grab(hands, hit, point);
  return view.tool === "draw" && !point.shift ? draw(hands, point) : frame(hands, point);
}

export function cursorOnGrid({ model }: Context, x: number, y: number): "default" | "ew-resize" | "move" | "crosshair" | "not-allowed" {
  const { track, view } = model;
  if (!track) return "not-allowed";
  const hit = view.tool === "erase" ? null : hitNote(view, model.notesOf(track.id), x, y);
  if (hit) return hit.end ? "ew-resize" : "move";
  return view.tool === "select" ? "default" : "crosshair";
}

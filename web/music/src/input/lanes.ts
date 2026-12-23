import type { Context } from "../actions.ts";
import { setView } from "../actions.ts";
import { levelOf, POINT_RADIUS, valueAt, VELOCITY_RANGE } from "../draw/lanes.ts";
import type { Note, Setting } from "../engine/contract.ts";
import { SHOWN_RANGES } from "../engine/settings.ts";
import { atOf, xOf } from "../view/geometry.ts";
import { NO_DRAFT } from "../view/model.ts";
import { snapDown } from "../view/time.ts";
import type { Gesture, Point } from "./drag.ts";

export type LaneHands = {
  readonly context: Context;
  readonly run: (work: Promise<unknown>) => void;
  readonly height: () => number;
  readonly show: (setting: Setting | null) => void;
};

const REACH = 9;

function nearest(notes: readonly Note[], x: number, position: (note: Note) => number, selection: ReadonlySet<number>): Note | null {
  let found: Note | null = null;
  let distance = REACH;
  for (const note of notes) {
    const away = Math.abs(position(note) - x) - (selection.has(note.id) ? 0.5 : 0);
    if (away < distance) [found, distance] = [note, away];
  }
  return found;
}

export function startOnVelocity({ context, run, height }: LaneHands, start: Point): Gesture | null {
  const { api, model } = context;
  const { track, view } = model;
  if (!track || start.button !== 0) return null;
  const note = nearest(model.notesOf(track.id), start.x, ({ at }) => xOf(view, at) + 2, new Set(view.selection));
  if (!note) return null;
  if (!view.selection.includes(note.id)) run(setView(context, { selection: [note.id] }));
  const notes = model.selectedNotes();
  const hidden = new Set(notes.map(({ id }) => id));
  let after: readonly Note[] = notes;
  const move = ({ y }: Point): void => {
    const change = Math.max(1, valueAt(height(), VELOCITY_RANGE, y)) - note.velocity;
    after = notes.map((each) => ({ ...each, velocity: Math.min(127, Math.max(1, each.velocity + change)) }));
    model.setDraft({ added: after, hidden, frame: null });
  };
  move(start);
  return {
    move,
    end() {
      const changes = after.map(({ id, velocity }) => ({ id, velocity }));
      run(api.request({ method: "note.update", params: { track: track.id, notes: changes } }));
      model.setDraft(NO_DRAFT);
    },
    cancel: () => model.setDraft(NO_DRAFT),
  };
}

export function startOnSetting({ context, run, height, show }: LaneHands, start: Point): Gesture | null {
  const { api, model } = context;
  const { track, view } = model;
  if (!track) return null;
  const range = SHOWN_RANGES[view.setting];
  const points = track.settings.filter(({ name }) => name === view.setting);
  const near = points.find(({ at }) => Math.abs(xOf(view, at) - start.x) <= REACH);
  if (start.button === 2 || view.tool === "erase") {
    if (near) run(api.request({ method: "setting.remove", params: { track: track.id, ids: [near.id] } }));
    return null;
  }
  if (start.button !== 0) return null;
  const at = near?.at ?? snapDown(atOf(view, start.x), start.alt ? 1 : view.grid);
  const onPoint = near && "value" in near && Math.abs(levelOf(height(), range, near.value) - start.y) <= POINT_RADIUS;
  let value = onPoint ? near.value : valueAt(height(), range, start.y);
  const display = (): void => show({ id: near?.id ?? -1, at, name: view.setting, value });
  display();
  return {
    move({ y }) {
      value = valueAt(height(), range, y);
      display();
    },
    end() {
      show(null);
      run(setView(context, { cursor_at: at, setting_value: value }));
      if (!onPoint || value !== near.value) run(api.request({ method: "setting.set", params: { track: track.id, at, name: view.setting, value } }));
    },
    cancel: () => show(null),
  };
}

import assert from "node:assert/strict";
import { test } from "node:test";
import { centeredTop, firstReaching, hitNote, keyOf, revealed, xOf, yOf } from "../src/view/geometry.ts";
import type { Gesture, Point } from "../src/input/drag.ts";
import type { GridHands } from "../src/input/grid.ts";
import { startOnGrid } from "../src/input/grid.ts";
import { startOnSetting, startOnVelocity } from "../src/input/lanes.ts";
import { Preview } from "../src/input/preview.ts";
import { turnWheel } from "../src/input/wheel.ts";
import type { View } from "../src/view/view.ts";
import type { Bench } from "./bench.ts";
import { bench, gameBench } from "./bench.ts";

type Made = Bench & { readonly hands: GridHands; readonly works: Promise<unknown>[]; readonly settle: () => Promise<void> };

function handed(made: Bench): Made {
  const works: Promise<unknown>[] = [];
  const run = (work: Promise<unknown>): void => void works.push(work);
  const hands = { context: made.context, preview: new Preview(made.context, run), run };
  return { ...made, hands, works, settle: async () => { while (works.length > 0) await works.shift(); } };
}

const at = (view: View, step: number, key: number, held: Partial<Point> = {}): Point => ({
  x: xOf(view, step) + 1,
  y: yOf(view, key) + view.key_height / 2,
  button: 0,
  shift: false,
  alt: false,
  ...held,
});

function drag(gesture: Gesture | null, ...points: Point[]): void {
  assert.ok(gesture);
  for (const point of points) gesture.move(point);
  gesture.end(points.at(-1) ?? assert.fail());
}

const edits = ({ calls }: Bench): string[] => calls.map(({ method }) => method).filter((name) => /^(?:note|setting)\./.test(name));
const notesOf = ({ model }: Bench) => model.notesOf(model.track?.id ?? -1).map(({ at: from, key, length }) => [from, key, length]);

async function drawn(): Promise<Made> {
  const made = handed(await bench());
  const { view } = made.model;
  drag(startOnGrid(made.hands, at(view, 48, 72)), at(view, 90, 72));
  await made.settle();
  return made;
}

test("a note is drawn on the grid with the length of the drag, in one command", async () => {
  const made = await drawn();
  assert.deepEqual(notesOf(made), [[48, 72, 48]]);
  assert.deepEqual(edits(made), ["note.add"]);
  assert.equal(made.model.view.selection.length, 1);
  assert.equal(made.model.draft.added.length, 0);
});

test("a note moves, gets longer, and comes back with undo", async () => {
  const made = await drawn();
  const { view } = made.model;
  drag(startOnGrid(made.hands, at(view, 60, 72)), at(view, 84, 74), at(view, 84, 75));
  await made.settle();
  assert.deepEqual(notesOf(made), [[72, 75, 48]]);
  const end = { ...at(view, 120, 75), x: xOf(view, 120) - 2 };
  drag(startOnGrid(made.hands, end), { ...end, x: xOf(view, 168) });
  await made.settle();
  assert.deepEqual(notesOf(made), [[72, 75, 96]]);
  assert.deepEqual(edits(made), ["note.add", "note.update", "note.update"]);
  await made.api.request({ method: "song.undo" });
  await made.api.request({ method: "song.undo" });
  assert.deepEqual(notesOf(made), [[48, 72, 48]]);
});

test("a click on a note chooses it and writes nothing", async () => {
  const made = await drawn();
  const { view } = made.model;
  drag(startOnGrid(made.hands, at(view, 60, 72)), at(view, 60, 72));
  await made.settle();
  assert.deepEqual(edits(made), ["note.add"]);
});

test("a gesture given up changes nothing and stops its sound", async () => {
  const made = await drawn();
  const { view } = made.model;
  const gesture = startOnGrid(made.hands, at(view, 60, 72));
  gesture?.move(at(view, 100, 80));
  assert.equal(made.model.draft.hidden.size, 1);
  gesture?.cancel();
  await made.settle();
  assert.deepEqual(notesOf(made), [[48, 72, 48]]);
  assert.equal(made.model.draft.hidden.size, 0);
  assert.deepEqual(made.calls.filter(({ method }) => method === "transport.preview").at(-1)?.params?.["velocity"], 0);
});

test("a frame chooses what it touches, and the right button erases it", async () => {
  const made = handed(await gameBench());
  const { api, model } = made;
  await api.request({ method: "view.set", params: { tool: "select", top: 60 } });
  const { view } = model;
  drag(startOnGrid(made.hands, at(view, 20, 58)), at(view, 0, 30));
  await made.settle();
  const inside = model.notesOf(model.track?.id ?? -1).filter((note) => note.at < 24).length;
  assert.equal(model.view.selection.length, inside);
  const [note] = model.selectedNotes();
  assert.ok(note);
  const before = notesOf(made).length;
  drag(startOnGrid(made.hands, at(view, note.at, note.key, { button: 2 })), at(view, note.at, note.key, { button: 2 }));
  await made.settle();
  assert.equal(notesOf(made).length, before - 1);
  assert.equal(model.view.selection.includes(note.id), false);
});

test("notes that leave the grid stop at its edges", async () => {
  const made = await drawn();
  const { view } = made.model;
  drag(startOnGrid(made.hands, at(view, 60, 72)), { ...at(view, 0, 72), x: -500, y: -9_000 });
  await made.settle();
  assert.deepEqual(notesOf(made), [[0, 127, 48]]);
});

test("a drag in the lanes writes one strength and one value", async () => {
  const made = handed(await gameBench());
  const lane = { ...made.hands, height: () => 60, show: () => undefined };
  const { view } = made.model;
  const [first] = made.model.notesOf(made.model.track?.id ?? -1);
  assert.ok(first);
  const bar = { x: xOf(view, first.at) + 2, y: 5, button: 0, shift: false, alt: false };
  drag(startOnVelocity(lane, bar), bar);
  const point = { ...bar, x: xOf(view, 96) + 1, y: 30 };
  drag(startOnSetting(lane, point), { ...point, y: 55 });
  await made.settle();
  assert.deepEqual(edits(made), ["note.update", "setting.set"]);
  assert.equal(made.model.notesOf(made.model.track?.id ?? -1)[0]?.velocity, 127);
  assert.deepEqual(made.calls.at(-1)?.params, { track: made.model.track?.id, at: 96, name: "volume", value: 0 });
});

test("the strengths of a selection change together and stop at their ends", async () => {
  const made = handed(await gameBench());
  const lane = { ...made.hands, height: () => 60, show: () => undefined };
  const track = made.model.track?.id ?? -1;
  const [soft, loud] = made.model.notesOf(track);
  assert.ok(soft && loud);
  await made.api.request({ method: "note.update", params: { track, notes: [{ id: soft.id, velocity: 20 }, { id: loud.id, velocity: 120 }] } });
  await made.api.request({ method: "view.set", params: { selection: [soft.id, loud.id] } });
  const strengths = (): number[] => made.model.selectedNotes().map(({ velocity }) => velocity);
  const bar = { x: xOf(made.model.view, soft.at) + 2, y: 30, button: 0, shift: false, alt: false };
  drag(startOnVelocity(lane, bar), bar);
  await made.settle();
  const [middle = 0, highest] = strengths();
  assert.ok(middle > 20 && middle < 127);
  assert.equal(highest, 127);
  drag(startOnVelocity(lane, bar), { ...bar, y: 60 });
  await made.settle();
  assert.deepEqual(strengths()[0], 1);
});

test("the wheel scrolls, and zooms around the pointer", async () => {
  const made = await gameBench();
  const wheel = { deltaX: 0, deltaY: 100, deltaMode: 0, ctrlKey: false, shiftKey: false, altKey: false };
  const { top } = made.model.view;
  await turnWheel(made.context, wheel, 0, 0, 30);
  assert.ok(made.model.view.top < top);
  await turnWheel(made.context, { ...wheel, shiftKey: true }, 0, 0, 30);
  assert.ok(made.model.view.left > 0);
  const before = made.model.view;
  await turnWheel(made.context, { ...wheel, deltaY: -200, ctrlKey: true }, 300, 0, 30);
  const { view } = made.model;
  assert.ok(view.step_width > before.step_width);
  assert.ok(Math.abs(view.left + 300 / view.step_width - (before.left + 300 / before.step_width)) < 1e-6);
});

test("a view shows a place with the least move, and never leaves the keys", () => {
  const view = { left: 100, top: 90, step_width: 2, key_height: 10, grid: 12 };
  const size = { width: 400, height: 200 };
  assert.deepEqual(revealed(view, size, 100, 89), { left: 100, top: 90 });
  assert.deepEqual(revealed(view, size, 288, 70), { left: 100, top: 90 });
  assert.deepEqual(revealed(view, size, 289, 60), { left: 239, top: 78 });
  assert.deepEqual(revealed(view, size, 12, 100), { left: 0, top: 103 });
  assert.deepEqual([revealed(view, size, 100, 127).top, revealed(view, size, 100, 0).top], [128, 20]);
  assert.deepEqual(revealed({ ...view, key_height: 200 }, size, 100, 60), { left: 100, top: 61 });
});

test("positions and notes of the grid agree", () => {
  const view = { left: 100, top: 90, step_width: 2, key_height: 10 };
  for (const key of [40, 60, 89]) assert.equal(keyOf(view, yOf(view, key) + 5), key);
  const notes = [0, 50, 100, 150].map((from, id) => ({ id, at: from, key: 60, velocity: 1, length: 20 }));
  assert.equal(firstReaching(notes, 120, 20), 2);
  assert.equal(hitNote(view, notes, 10, yOf(view, 60) + 1)?.note.id, 2);
  assert.equal(hitNote(view, notes, 38, yOf(view, 60) + 1)?.end, true);
  assert.equal(hitNote(view, notes, 60, yOf(view, 60) + 1), null);
  assert.equal(centeredTop(notes, view, 200), 70.5);
});

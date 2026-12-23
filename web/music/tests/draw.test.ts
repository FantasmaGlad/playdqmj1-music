import assert from "node:assert/strict";
import { test } from "node:test";
import { drawGrid } from "../src/draw/grid.ts";
import { drawKeys } from "../src/draw/keys.ts";
import type { Palette } from "../src/draw/palette.ts";
import { readPalette } from "../src/draw/palette.ts";
import { Surface } from "../src/draw/surface.ts";
import type { Note } from "../src/engine/contract.ts";
import { widthOf, xOf, yOf } from "../src/view/geometry.ts";
import { Frame } from "../src/view/frame.ts";
import type { Part } from "../src/view/frame.ts";
import { NO_DRAFT } from "../src/view/model.ts";
import type { View } from "../src/view/view.ts";
import { FIRST_VIEW } from "../src/view/view.ts";
import { bench, gameBench } from "./bench.ts";

type Operation = readonly [name: string, ...given: unknown[]];

const PALETTE: Palette = readPalette({ getPropertyValue: (name) => name });
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function drawingSurface(width: number, height: number, scale = 1): { surface: Surface; operations: Operation[] } {
  const operations: Operation[] = [];
  const state: Record<string, unknown> = {};
  const context = new Proxy(state, {
    get: (_, name: string) => (name in state ? state[name] : (...given: unknown[]) => void operations.push([name, ...given, state["fillStyle"]])),
  });
  const surface = new Surface({ id: "test", width: 0, height: 0, getContext: () => context } as unknown as HTMLCanvasElement);
  surface.fit(width, height, scale);
  return { surface, operations };
}

const note = (id: number, at: number, key: number, length: number): Note => ({ id, at, key, velocity: 100, length });

function notesDrawn(view: View, notes: readonly Note[]): number[][] {
  const { surface, operations } = drawingSurface(600, 280);
  const longest = Math.max(...notes.map(({ length }) => length));
  const track = { id: 1, name: "", program: 0, muted: false, solo: false, steps: 5_000, loop_start: null, notes: notes.length, settings: [] };
  drawGrid(surface, PALETTE, { view, track, notes, longest, lost: new Set(), lostColor: "lost", draft: NO_DRAFT, color: "track", focused: false });
  return operations.filter(([name]) => name === "roundRect").map(([, x, y, width, height]) => [x, y, width, height] as number[]);
}

test("a note is drawn on the row of its key, at its step, over its length", () => {
  const view = { ...FIRST_VIEW, left: 48, top: 72 };
  const [shown] = notesDrawn(view, [note(1, 96, 60, 24)]);
  assert.deepEqual(shown, [xOf(view, 96) + 0.5, yOf(view, 60) + 1, widthOf(view, { length: 24 }) - 1, view.key_height - 2]);
  assert.equal(yOf(view, 60), 11 * view.key_height);
});

test("a long note that began before the view is drawn, one that begins after it is not", () => {
  const view = { ...FIRST_VIEW, left: 1_000, top: 72 };
  const drawn = notesDrawn(view, [note(1, 0, 60, 2_000), note(2, 10, 61, 12), note(3, 1_100, 62, 12), note(4, 3_000, 63, 12)]);
  const xs = drawn.map(([x]) => x);
  assert.ok(xs.includes(xOf(view, 0) + 0.5) && xs.includes(xOf(view, 1_100) + 0.5));
  assert.ok(!xs.includes(xOf(view, 3_000) + 0.5));
});

test("a surface has the points of the screen, and changes only with it", () => {
  const { surface, operations } = drawingSurface(300, 200, 2);
  assert.deepEqual([surface.canvas.width, surface.canvas.height], [600, 400]);
  surface.clear("panel");
  assert.deepEqual(operations.map((each) => each.slice(0, -1)), [["setTransform", 2, 0, 0, 2, 0, 0], ["fillRect", 0, 0, 300, 200]]);
  assert.deepEqual([surface.fit(300, 200, 2), surface.fit(300, 200, 1), surface.fit(301, 200, 1)], [false, true, true]);
});

test("the piano draws each stroke once", () => {
  const { surface, operations } = drawingSurface(72, 280);
  drawKeys(surface, PALETTE, FIRST_VIEW, new Set([70]), NAMES);
  const strokes = operations.filter(([name]) => name === "fillRect").map((each) => JSON.stringify(each));
  assert.ok(strokes.length > 20);
  assert.equal(new Set(strokes).size, strokes.length);
  assert.ok(strokes.some((each) => each.includes("--playing")));
  assert.deepEqual(operations.filter(([name]) => name === "fillText").map(([, name]) => name), ["C5"]);
});

test("several marks make one image, and each watcher runs once in it", () => {
  const images: (() => void)[] = [];
  const frame = new Frame((run) => void images.push(run));
  const ran: string[] = [];
  frame.on(["song", "view"], () => ran.push("both"));
  frame.on(["rom"], () => ran.push("rom"));
  frame.mark("song");
  frame.mark("view", "song");
  assert.equal(images.length, 1);
  images[0]?.();
  assert.deepEqual(ran, ["both"]);
  frame.mark("rom");
  assert.equal(images.length, 2);
});

test("only what a drawing shows makes it drawn again", async () => {
  const { api, model } = await bench();
  const marked: Part[] = [];
  const { frame } = model as unknown as { frame: Frame };
  frame.mark = (...parts) => void marked.push(...parts);
  for (const change of [{ menu: "sound" }, { dialog: "help" }, { tool: "select" }, { songs_search: "a" }, { left: model.view.left }] as const) model.setView(change);
  assert.deepEqual([...new Set(marked)], ["view"]);
  for (const change of [{ left: 12 }, { cursor_key: 1 }, { selection: [1] }, { setting: "pan" }, { settings: true }] as const) {
    marked.length = 0;
    model.setView(change);
    assert.deepEqual(marked, ["view", "scene"], Object.keys(change)[0]);
  }
  marked.length = 0;
  await api.request({ method: "transport.set", params: { volume: 50 } });
  assert.deepEqual(marked, ["transport"]);
  model.refreshTransport();
  assert.deepEqual(marked, ["transport"]);
});

test("another track has another selection", async () => {
  const { model } = await gameBench();
  const [first, second] = model.song?.tracks ?? [];
  model.setView({ track: first?.id ?? null, selection: [1, 2] });
  model.setView({ track: first?.id ?? null });
  assert.deepEqual(model.view.selection, [1, 2]);
  model.setView({ track: second?.id ?? null });
  assert.deepEqual(model.view.selection, []);
});

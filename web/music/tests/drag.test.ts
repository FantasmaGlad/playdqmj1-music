import assert from "node:assert/strict";
import { test } from "node:test";
import { Drags } from "../src/input/drag.ts";
import { Preview } from "../src/input/preview.ts";
import { gameBench } from "./bench.ts";

class Canvas extends EventTarget {
  readonly captured: number[] = [];
  getBoundingClientRect = () => ({ left: 10, top: 20 });
  setPointerCapture = (pointer: number): void => void this.captured.push(pointer);

  send(type: string, pointerId: number, x = 0, pointerType = "mouse"): void {
    this.dispatchEvent(Object.assign(new Event(type), { pointerId, pointerType, clientX: x, clientY: 20, button: 0, shiftKey: false, altKey: false }));
  }
}

test("a gesture belongs to the pointer that began it", () => {
  const canvas = new Canvas();
  const seen: string[] = [];
  const drags = new Drags();
  drags.listen(canvas as unknown as HTMLElement, ({ x }) => {
    seen.push(`start ${x}`);
    return { move: (point) => void seen.push(`move ${point.x}`), end: (point) => void seen.push(`end ${point.x}`), cancel: () => void seen.push("cancel") };
  });
  canvas.send("pointerdown", 1, 10);
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) canvas.send(type, 2, 99);
  canvas.send("pointermove", 1, 15);
  canvas.send("pointerup", 1, 30);
  assert.deepEqual(seen, ["start 0", "move 5", "end 20"]);
  canvas.send("pointerdown", 3, 10);
  canvas.send("pointercancel", 3);
  assert.deepEqual([seen.at(-1), drags.cancel(), canvas.captured], ["cancel", false, [1, 3]]);
});

test("a second finger gives the gesture up for the one of two fingers, and a mouse never does", () => {
  const seen: string[] = [];
  const named = (name: string) => ({ x }: { x: number }) => {
    seen.push(`${name} at ${x}`);
    return { move: (point: { x: number }) => void seen.push(`${name} to ${point.x}`), end: () => void seen.push(`${name} ends`), cancel: () => void seen.push(`${name} given up`) };
  };
  const [canvas, other, drags] = [new Canvas(), new Canvas(), new Drags()];
  for (const target of [canvas, other]) drags.listen(target as unknown as HTMLElement, named("one"), named("two"));
  canvas.send("pointerdown", 1, 10, "touch");
  canvas.send("pointerdown", 2, 30, "mouse");
  other.send("pointerdown", 3, 30, "touch");
  canvas.send("pointerdown", 4, 30, "touch");
  canvas.send("pointerdown", 5, 90, "touch");
  canvas.send("pointermove", 1, 50, "touch");
  canvas.send("pointermove", 5, 99, "touch");
  canvas.send("pointerup", 4, 30, "touch");
  canvas.send("pointermove", 1, 70, "touch");
  assert.deepEqual(seen, ["one at 0", "one given up", "two at 10", "two to 30", "two ends"]);
  canvas.send("pointerdown", 6, 30, "touch");
  canvas.send("pointercancel", 6, 30, "touch");
  canvas.send("pointerdown", 7, 30, "touch");
  canvas.send("pointerup", 7, 30, "touch");
  canvas.send("pointerup", 1, 70, "touch");
  assert.deepEqual(seen.slice(5), ["two at 40", "two given up", "two at 40", "two ends"]);
  assert.equal(drags.cancel(), false);
});

test("the notes held stop together, each once", async () => {
  const { context, calls } = await gameBench();
  const preview = new Preview(context, (work) => void work);
  for (const [source, key] of [["KeyA", 60], ["KeyS", 62], ["KeyA", 60]] as const) preview.press(source, key);
  preview.releaseAll();
  preview.releaseAll();
  assert.deepEqual(calls.map(({ params }) => [params?.["key"], params?.["velocity"]]), [[60, 100], [62, 100], [60, 0], [62, 0]]);
});

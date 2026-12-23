import assert from "node:assert/strict";
import { test } from "node:test";
import { Drags } from "../src/input/drag.ts";
import { Preview } from "../src/input/preview.ts";
import { gameBench } from "./bench.ts";

class Canvas extends EventTarget {
  readonly captured: number[] = [];
  getBoundingClientRect = () => ({ left: 10, top: 20 });
  setPointerCapture = (pointer: number): void => void this.captured.push(pointer);

  send(type: string, pointerId: number, x = 0): void {
    this.dispatchEvent(Object.assign(new Event(type), { pointerId, clientX: x, clientY: 20, button: 0, shiftKey: false, altKey: false }));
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

test("the notes held stop together, each once", async () => {
  const { context, calls } = await gameBench();
  const preview = new Preview(context, (work) => void work);
  for (const [source, key] of [["KeyA", 60], ["KeyS", 62], ["KeyA", 60]] as const) preview.press(source, key);
  preview.releaseAll();
  preview.releaseAll();
  assert.deepEqual(calls.map(({ params }) => [params?.["key"], params?.["velocity"]]), [[60, 100], [62, 100], [60, 0], [62, 0]]);
});

import type { Curve, Point } from "./font.ts";

const STEPS = 8;
const THINNEST = 1e-6;

export class Coverage {
  readonly width: number;
  readonly height: number;
  readonly #changes: Float32Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.#changes = new Float32Array(width * height + 2);
  }

  add([start, control, end]: Curve): void {
    let from = start;
    for (let step = 1; step <= STEPS; step++) {
      const t = step / STEPS;
      const at = (axis: 0 | 1): number => (1 - t) * (1 - t) * start[axis] + 2 * t * (1 - t) * control[axis] + t * t * end[axis];
      const to: Point = [at(0), at(1)];
      this.#line(from, to);
      from = to;
    }
  }

  values(): Float32Array {
    const result = new Float32Array(this.width * this.height);
    let sum = 0;
    for (let at = 0; at < result.length; at++) {
      sum += this.#changes[at] ?? 0;
      result[at] = Math.min(Math.abs(sum), 1);
    }
    return result;
  }

  #line(from: Point, to: Point): void {
    if (from[1] === to[1]) return;
    const [sign, [left, top], [right, bottom]] = from[1] < to[1] ? [1, from, to] : [-1, to, from];
    if (top < 0 || bottom > this.height || Math.min(left, right) < 0 || Math.max(left, right) >= this.width) {
      throw new Error("a letter leaves the image");
    }
    const slope = (right - left) / (bottom - top);
    for (let row = Math.floor(top); row < bottom; row++) {
      const [high, low] = [Math.max(top, row), Math.min(bottom, row + 1)];
      this.#span(row, left + (high - top) * slope, left + (low - top) * slope, sign * (low - high));
    }
  }

  #span(row: number, one: number, other: number, area: number): void {
    const [near, far] = one < other ? [one, other] : [other, one];
    const first = Math.floor(near);
    const last = Math.max(Math.ceil(far), first + 1);
    let before = 0;
    for (let column = first; column < last; column++) {
      const covered = passed(near, far, column + 1);
      this.#change(row, column, area * (covered - before));
      before = covered;
    }
    this.#change(row, last, area * (1 - before));
  }

  #change(row: number, column: number, amount: number): void {
    const at = row * this.width + column;
    this.#changes[at] = (this.#changes[at] ?? 0) + amount;
  }
}

function mean(near: number, far: number, edge: number): number {
  const [before, after] = [Math.max(edge - near, 0), Math.max(edge - far, 0)];
  return far - near < THINNEST ? before : (before * before - after * after) / (2 * (far - near));
}

const passed = (near: number, far: number, edge: number): number => mean(near, far, edge) - mean(near, far, edge - 1);

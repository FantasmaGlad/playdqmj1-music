export type Point = { readonly x: number; readonly y: number; readonly button: number; readonly shift: boolean; readonly alt: boolean };
export type Gesture = { move(point: Point): void; end(point: Point): void; cancel(): void };

type Start = (point: Point) => Gesture | null;
type Held = { readonly target: HTMLElement; readonly points: Map<number, Point>; gesture: Gesture };

const AT_REST: Gesture = { move: () => undefined, end: () => undefined, cancel: () => undefined };

function middle(points: ReadonlyMap<number, Point>, last: Point): Point {
  const all = [...points.values()];
  const mean = (axis: "x" | "y"): number => all.reduce((sum, point) => sum + point[axis], 0) / all.length;
  return { ...last, x: mean("x"), y: mean("y") };
}

export class Drags {
  private current: Held | null = null;

  listen(target: HTMLElement, start: Start, withTwo?: Start): void {
    const pointOf = (event: PointerEvent): Point => {
      const { left, top } = target.getBoundingClientRect();
      return { x: event.clientX - left, y: event.clientY - top, button: event.button, shift: event.shiftKey, alt: event.altKey };
    };
    const lifted = (event: PointerEvent, finish: (gesture: Gesture, point: Point) => void): void => {
      const { held, point } = followed(event) ?? {};
      if (!held || !point) return;
      const { gesture } = held;
      held.points.delete(event.pointerId);
      held.gesture = AT_REST;
      if (held.points.size === 0) this.current = null;
      finish(gesture, point);
    };
    const followed = (event: PointerEvent): { held: Held; point: Point } | null => {
      const held = this.current;
      if (!held?.points.has(event.pointerId)) return null;
      const point = pointOf(event);
      held.points.set(event.pointerId, point);
      return { held, point: middle(held.points, point) };
    };
    target.addEventListener("contextmenu", (event) => event.preventDefault());
    target.addEventListener("pointerdown", (event) => {
      const begun = this.current ? this.joined(this.current, target, event, pointOf(event), withTwo) : this.begun(target, event, pointOf(event), start);
      if (begun) target.setPointerCapture(event.pointerId);
    });
    target.addEventListener("pointermove", (event) => {
      const { held, point } = followed(event) ?? {};
      if (point) held?.gesture.move(point);
    });
    target.addEventListener("pointerup", (event) => lifted(event, (gesture, point) => gesture.end(point)));
    target.addEventListener("pointercancel", (event) => lifted(event, (gesture) => gesture.cancel()));
  }

  get isActive(): boolean {
    return this.current !== null;
  }

  cancel(): boolean {
    const { current } = this;
    this.current = null;
    current?.gesture.cancel();
    return current !== null;
  }

  private begun(target: HTMLElement, { pointerId }: PointerEvent, point: Point, start: Start): boolean {
    const gesture = start(point);
    if (gesture) this.current = { target, points: new Map([[pointerId, point]]), gesture };
    return gesture !== null;
  }

  private joined(held: Held, target: HTMLElement, { pointerId, pointerType }: PointerEvent, point: Point, withTwo?: Start): boolean {
    if (!withTwo || held.target !== target || pointerType !== "touch" || held.points.size > 1) return false;
    held.gesture.cancel();
    held.points.set(pointerId, point);
    const gesture = withTwo(middle(held.points, point));
    if (gesture) held.gesture = gesture;
    else this.current = null;
    return gesture !== null;
  }
}

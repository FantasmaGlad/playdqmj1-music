export type Point = { readonly x: number; readonly y: number; readonly button: number; readonly shift: boolean; readonly alt: boolean };
export type Gesture = { move(point: Point): void; end(point: Point): void; cancel(): void };

export class Drags {
  private current: { readonly gesture: Gesture; readonly pointer: number } | null = null;

  listen(target: HTMLElement, start: (point: Point) => Gesture | null): void {
    const pointOf = (event: PointerEvent): Point => {
      const { left, top } = target.getBoundingClientRect();
      return { x: event.clientX - left, y: event.clientY - top, button: event.button, shift: event.shiftKey, alt: event.altKey };
    };
    target.addEventListener("contextmenu", (event) => event.preventDefault());
    target.addEventListener("pointerdown", (event) => {
      if (this.current) return;
      const gesture = start(pointOf(event));
      if (!gesture) return;
      this.current = { gesture, pointer: event.pointerId };
      target.setPointerCapture(event.pointerId);
    });
    target.addEventListener("pointermove", (event) => {
      if (this.current?.pointer === event.pointerId) this.current.gesture.move(pointOf(event));
    });
    target.addEventListener("pointerup", (event) => {
      if (this.current?.pointer !== event.pointerId) return;
      const { gesture } = this.current;
      this.current = null;
      gesture.end(pointOf(event));
    });
    target.addEventListener("pointercancel", (event) => {
      if (this.current?.pointer === event.pointerId) this.cancel();
    });
  }

  cancel(): boolean {
    const { current } = this;
    this.current = null;
    current?.gesture.cancel();
    return current !== null;
  }
}

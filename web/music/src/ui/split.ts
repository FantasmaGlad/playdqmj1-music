import type { Drags } from "../input/drag.ts";
import type { View } from "../view/view.ts";
import { find } from "./dom.ts";

const KEY_STEP = 24;
const LEAST_TRACKS = 42;
const LEAST_EDITOR = 260;

export class Split {
  private readonly root: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly tracks: HTMLElement;
  private readonly editor: HTMLElement;
  private readonly set: (change: Partial<View>) => void;

  constructor(root: HTMLElement, drags: Drags, set: (change: Partial<View>) => void) {
    this.root = root;
    this.bar = find(root, "split", HTMLElement);
    this.tracks = find(root, "tracks", HTMLElement);
    this.editor = find(root, "roll", HTMLElement);
    this.set = set;
    drags.listen(this.bar, (start) => {
      const from = this.tracks.clientHeight;
      const shift = this.bar.getBoundingClientRect().top;
      const move = ({ y }: { y: number }): void => this.move(from + this.bar.getBoundingClientRect().top + y - shift - start.y);
      return { move, end: () => undefined, cancel: () => undefined };
    });
    this.bar.addEventListener("dblclick", () => this.set({ tracks_height: 0 }));
    this.bar.addEventListener("keydown", (event) => {
      const step = event.key === "ArrowDown" ? KEY_STEP : event.key === "ArrowUp" ? -KEY_STEP : 0;
      if (step === 0) return;
      event.preventDefault();
      event.stopPropagation();
      this.move(this.tracks.clientHeight + step);
    });
  }

  refresh({ tracks_height }: View): void {
    if (tracks_height === 0) this.root.style.removeProperty("--tracks-height");
    else this.root.style.setProperty("--tracks-height", `${tracks_height}px`);
    const height = this.tracks.clientHeight;
    this.bar.setAttribute("aria-valuemax", String(this.highest(height)));
    this.bar.setAttribute("aria-valuenow", String(height));
  }

  private highest(height: number): number {
    return Math.max(height, height + this.editor.clientHeight - LEAST_EDITOR);
  }

  private move(height: number): void {
    const highest = this.highest(this.tracks.clientHeight);
    this.set({ tracks_height: Math.round(Math.min(highest, Math.max(LEAST_TRACKS, height))) });
  }
}

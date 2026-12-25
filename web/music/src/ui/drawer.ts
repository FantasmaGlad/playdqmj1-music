import { remember, remembered } from "../memory.ts";
import type { View } from "../view/view.ts";
import { find } from "./dom.ts";

const REMEMBERED = "playdqmj1-music.songs";
const NARROW = "(max-width: 56rem)";
const COVERED = ["tracks", "split", "editor"];

function wasOpen(): boolean | null {
  const state = remembered(REMEMBERED);
  return state === null ? null : state === "open";
}

export class Drawer {
  private readonly root: HTMLElement;
  private readonly covered: readonly HTMLElement[];
  private readonly tab: HTMLElement;
  private readonly title: HTMLElement;
  private readonly narrow: MediaQueryList;
  private isOpen: boolean;

  constructor(root: HTMLElement, set: (change: Partial<View>) => void) {
    this.root = root;
    this.covered = COVERED.map((id) => find(root, id, HTMLElement));
    this.tab = find(root, "show-songs", HTMLElement);
    this.title = find(root, "songs-title", HTMLElement);
    this.narrow = matchMedia(NARROW);
    this.isOpen = wasOpen() ?? !this.narrow.matches;
    this.narrow.addEventListener("change", ({ matches }) => {
      this.isOpen = !matches && (wasOpen() ?? true);
      set({ songs: this.isOpen });
    });
    const close = (): void => set({ songs: false });
    root.addEventListener("click", ({ target }) => {
      if (target === root && this.covers()) close();
    });
    for (const part of [this.tab, find(root, "songs", HTMLElement)]) {
      part.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !this.covers()) return;
        event.stopPropagation();
        close();
        this.tab.focus();
      });
    }
    set({ songs: this.isOpen });
  }

  refresh({ songs }: View): void {
    const changes = songs !== this.isOpen;
    if (changes) remember(REMEMBERED, songs ? "open" : "closed");
    this.isOpen = songs;
    this.show();
    if (changes && this.covers() && document.activeElement === this.tab) this.title.focus();
  }

  private covers(): boolean {
    return this.isOpen && this.narrow.matches;
  }

  private show(): void {
    this.root.dataset["songs"] = this.isOpen ? "open" : "closed";
    for (const part of this.covered) part.inert = this.covers();
  }
}

import type { Menu } from "../view/view.ts";
import { MENUS } from "../view/view.ts";
import { find } from "./dom.ts";

const GAP = 6;

type Open = { readonly panel: HTMLElement; readonly opener: HTMLElement };

function nextItem(items: readonly HTMLElement[], { key, ctrlKey, metaKey, altKey }: KeyboardEvent): HTMLElement | undefined {
  const at = items.findIndex((item) => item === document.activeElement);
  if (key === "ArrowDown") return items[(at + 1) % items.length];
  if (key === "ArrowUp") return items[(at <= 0 ? items.length : at) - 1];
  if (key === "Home") return items[0];
  if (key === "End") return items.at(-1);
  if (key.length !== 1 || key === " " || ctrlKey || metaKey || altKey) return undefined;
  const starts = (item: HTMLElement): boolean => item.querySelector(".name")?.textContent.toLowerCase().startsWith(key.toLowerCase()) ?? false;
  return [...items.slice(at + 1), ...items.slice(0, at + 1)].find(starts);
}

export class Menus {
  private readonly panels: ReadonlyMap<Menu, HTMLElement>;
  private readonly root: HTMLElement;
  private readonly shown: () => Menu;
  private readonly close: () => void;
  private open: Open | null = null;

  constructor(root: HTMLElement, shown: () => Menu, close: () => void) {
    this.root = root;
    this.shown = shown;
    this.close = close;
    this.panels = new Map(MENUS.filter((name) => name !== "none").map((name) => [name, find(root, `menu-${name}-panel`, HTMLElement)]));
    document.addEventListener("pointerdown", ({ target }) => {
      if (this.open && target instanceof Element && !target.closest(".menu, .opener")) close();
    });
    window.addEventListener("resize", () => this.open && close());
    for (const panel of this.panels.values()) this.listen(panel);
    root.addEventListener("keydown", (event) => this.pressed(event));
  }

  hideOld(): void {
    if (this.open && this.panels.get(this.shown()) !== this.open.panel) this.hide(this.open);
  }

  refresh(): void {
    const panel = this.panels.get(this.shown()) ?? null;
    const opener = this.root.querySelector<HTMLElement>('.opener[aria-expanded="true"]');
    if (this.open && (this.open.panel !== panel || this.open.opener !== opener)) this.hide(this.open);
    if (panel && opener && !this.open) this.show({ panel, opener });
  }

  private listen(panel: HTMLElement): void {
    panel.addEventListener("click", ({ target }) => {
      const item = target instanceof Element ? target.closest("[data-action]") : null;
      if (item && item.getAttribute("aria-disabled") !== "true") this.close();
    });
    panel.addEventListener("pointermove", ({ target }) => {
      if (target instanceof Element) target.closest<HTMLElement>("[data-action]")?.focus({ preventScroll: true });
    });
  }

  private show(open: Open): void {
    this.open = open;
    const { panel, opener } = open;
    panel.showPopover();
    const { left, top, bottom } = opener.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    const below = bottom + GAP + height <= innerHeight - GAP;
    panel.style.left = `${Math.max(GAP, Math.min(left, innerWidth - width - GAP))}px`;
    panel.style.top = `${Math.max(GAP, below ? bottom + GAP : top - GAP - height)}px`;
    panel.querySelector<HTMLElement>("[data-action]")?.focus();
  }

  private hide({ panel, opener }: Open): void {
    this.open = null;
    const inside = panel.contains(document.activeElement);
    panel.hidePopover();
    if (inside && opener.isConnected) opener.focus();
  }

  private pressed(event: KeyboardEvent): void {
    if (!this.open) {
      this.openWithArrow(event);
      return;
    }
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      this.close();
      return;
    }
    const next = nextItem([...this.open.panel.querySelectorAll<HTMLElement>("[data-action]")], event);
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  private openWithArrow(event: KeyboardEvent): void {
    const opener = event.key === "ArrowDown" && event.target instanceof Element ? event.target.closest<HTMLElement>(".opener:focus-visible") : null;
    if (!opener) return;
    event.preventDefault();
    event.stopPropagation();
    opener.click();
  }
}

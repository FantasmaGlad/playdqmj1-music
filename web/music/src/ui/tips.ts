import { find, part, setText } from "./dom.ts";

const DELAY_MS = 450;
const GAP = 8;

const textOf = (owner: HTMLElement): string => owner.dataset["tip"] ?? owner.querySelector(".name")?.textContent ?? "";

function ownerOf(target: EventTarget | null): HTMLElement | null {
  const owner = target instanceof Element ? target.closest<HTMLElement>(".tool, .drawn") : null;
  return owner && textOf(owner) !== "" && !owner.closest(".answers") ? owner : null;
}

export class Tips {
  private readonly tip: HTMLElement;
  private readonly name: HTMLElement;
  private readonly keys: HTMLElement;
  private owner: HTMLElement | null = null;
  private pressed: HTMLElement | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(root: HTMLElement) {
    this.tip = find(root, "tip", HTMLElement);
    this.name = part(this.tip, "span");
    this.keys = part(this.tip, "kbd");
    root.addEventListener("pointerover", ({ target, pointerType }) => {
      const owner = pointerType === "touch" ? null : ownerOf(target);
      if (owner !== this.pressed) this.pressed = null;
      if (owner !== this.owner && (owner === null || owner !== this.pressed)) this.plan(owner, DELAY_MS);
    });
    root.addEventListener("focusin", ({ target }) => {
      if (target instanceof Element && target.matches(":focus-visible")) this.plan(ownerOf(target), 0);
    });
    root.addEventListener("pointerdown", ({ target }) => {
      this.pressed = ownerOf(target);
      this.plan(null, 0);
    });
    for (const type of ["focusout", "pointerleave"]) root.addEventListener(type, () => this.plan(null, 0));
    window.addEventListener("keydown", () => this.plan(null, 0), { capture: true });
  }

  private plan(owner: HTMLElement | null, delay: number): void {
    clearTimeout(this.timer);
    this.owner = owner;
    if (owner) this.timer = setTimeout(() => this.show(owner), delay);
    else this.tip.hidePopover();
  }

  private show(owner: HTMLElement): void {
    if (!owner.isConnected || owner.getAttribute("aria-expanded") === "true") return;
    setText(this.name, textOf(owner));
    setText(this.keys, owner.dataset["keys"] ?? "");
    this.keys.hidden = this.keys.textContent === "";
    this.tip.showPopover();
    const { left, width, top, bottom } = owner.getBoundingClientRect();
    const size = this.tip.getBoundingClientRect();
    const below = bottom + GAP + size.height <= innerHeight;
    this.tip.style.left = `${Math.max(GAP, Math.min(left + width / 2 - size.width / 2, innerWidth - size.width - GAP))}px`;
    this.tip.style.top = `${below ? bottom + GAP : top - GAP - size.height}px`;
  }
}

const STOPS = "button, select";

function stopsOf(toolbar: HTMLElement): HTMLElement[] {
  return [...toolbar.querySelectorAll<HTMLElement>(STOPS)].filter((stop) => !stop.closest(".menu") && stop.checkVisibility());
}

function choose(toolbar: HTMLElement, chosen: HTMLElement): void {
  for (const stop of toolbar.querySelectorAll<HTMLElement>(STOPS)) if (!stop.closest(".menu")) stop.tabIndex = stop === chosen ? 0 : -1;
}

function nextStop(stops: readonly HTMLElement[], at: number, key: string): HTMLElement | undefined {
  if (key === "ArrowRight") return stops[(at + 1) % stops.length];
  if (key === "ArrowLeft") return stops[(at + stops.length - 1) % stops.length];
  if (key === "Home") return stops[0];
  return key === "End" ? stops.at(-1) : undefined;
}

function moveFocus(toolbar: HTMLElement, event: KeyboardEvent): void {
  const { target, key, ctrlKey, metaKey, altKey, shiftKey } = event;
  if (!(target instanceof HTMLElement) || !target.matches(STOPS) || !target.matches(":focus-visible") || target.closest(".menu")) return;
  if (ctrlKey || metaKey || altKey || shiftKey) return;
  const stops = stopsOf(toolbar);
  const next = nextStop(stops, stops.indexOf(target), key);
  if (!next) return;
  event.preventDefault();
  event.stopPropagation();
  next.focus();
}

export function listenToolbars(root: HTMLElement): void {
  for (const toolbar of root.querySelectorAll<HTMLElement>("[role=toolbar]")) {
    const settle = (): void => {
      const stops = stopsOf(toolbar);
      const [first] = stops;
      if (first && stops.filter(({ tabIndex }) => tabIndex === 0).length !== 1) choose(toolbar, first);
    };
    new ResizeObserver(settle).observe(toolbar);
    toolbar.addEventListener("focusin", ({ target }) => {
      if (target instanceof HTMLElement && target.matches(STOPS) && !target.closest(".menu")) choose(toolbar, target);
    });
    toolbar.addEventListener("keydown", (event) => moveFocus(toolbar, event));
  }
}

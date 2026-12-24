const SLACK = 1;

export type Cut = Readonly<Partial<Record<"above" | "below" | "before" | "after", boolean>>>;

export function showCut(element: HTMLElement, cut: Cut): void {
  const sides = Object.entries(cut).filter(([, isCut]) => isCut).map(([side]) => side).join(" ");
  if (element.dataset["cut"] !== sides) element.dataset["cut"] = sides;
}

function measure(scroller: HTMLElement): void {
  const { scrollTop, scrollHeight, clientHeight } = scroller;
  showCut(scroller, { above: scrollTop > SLACK, below: scrollTop + clientHeight < scrollHeight - SLACK });
  if (scroller.matches(".body")) scroller.tabIndex = scrollHeight > clientHeight + SLACK ? 0 : -1;
}

export function listenEdges(root: ParentNode): void {
  for (const scroller of root.querySelectorAll<HTMLElement>(".scroller")) {
    const show = (): void => measure(scroller);
    const sizes = new ResizeObserver(show);
    for (const box of [scroller, ...scroller.children]) sizes.observe(box);
    new MutationObserver(show).observe(scroller, { childList: true });
    scroller.addEventListener("scroll", show, { passive: true });
  }
}

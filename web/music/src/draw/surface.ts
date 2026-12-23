export class Surface {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  width = 0;
  height = 0;
  private scale = 1;

  constructor(canvas: HTMLCanvasElement) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error(`no 2D drawing on #${canvas.id}`);
    this.canvas = canvas;
    this.context = context;
  }

  fit(width: number, height: number, scale: number): boolean {
    if (width === this.width && height === this.height && scale === this.scale) return false;
    this.width = width;
    this.height = height;
    this.scale = scale;
    this.canvas.width = Math.round(width * scale);
    this.canvas.height = Math.round(height * scale);
    return true;
  }

  clear(color: string): CanvasRenderingContext2D {
    const { context } = this;
    context.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    context.globalAlpha = 1;
    context.fillStyle = color;
    context.fillRect(0, 0, this.width, this.height);
    return context;
  }
}

export function onResize(surfaces: readonly Surface[], view: Window, changed: () => void): void {
  const measure = (): void => {
    const scale = Math.max(1, view.devicePixelRatio);
    const resized = surfaces.map((surface) => surface.fit(surface.canvas.clientWidth, surface.canvas.clientHeight, scale));
    if (resized.includes(true)) changed();
  };
  const observer = new ResizeObserver(measure);
  for (const { canvas } of surfaces) observer.observe(canvas);
  view.addEventListener("resize", measure);
  measure();
}

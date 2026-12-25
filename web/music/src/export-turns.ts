const IMAGE_WITHIN_MS = 100;

export class ExportTurns {
  private readonly channel = new MessageChannel();
  private frame: number | null = null;
  private late: ReturnType<typeof setTimeout> | undefined;

  constructor(run: () => void) {
    this.channel.port1.addEventListener("message", run);
    this.channel.port1.start();
    document.addEventListener("visibilitychange", () => {
      if (this.frame !== null && document.visibilityState === "hidden") this.post();
    });
  }

  next(): void {
    this.late = setTimeout(() => this.post(), IMAGE_WITHIN_MS);
    if (document.visibilityState === "hidden") this.post();
    else this.frame = requestAnimationFrame(() => this.post());
  }

  private post(): void {
    clearTimeout(this.late);
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.channel.port2.postMessage(null);
  }
}

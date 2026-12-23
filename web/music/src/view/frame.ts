export type Part = "rom" | "song" | "transport" | "view" | "scene" | "draft" | "budget" | "export" | "songs" | "kept";

type Watcher = { readonly parts: readonly Part[]; readonly run: () => void };

export class Frame {
  private readonly schedule: (run: () => void) => void;
  private readonly watchers: Watcher[] = [];
  private marked = new Set<Part>();
  private pending = false;

  constructor(schedule: (run: () => void) => void) {
    this.schedule = schedule;
  }

  on(parts: readonly Part[], run: () => void): void {
    this.watchers.push({ parts, run });
  }

  mark(...parts: Part[]): void {
    for (const part of parts) this.marked.add(part);
    if (this.pending) return;
    this.pending = true;
    this.schedule(() => this.flush());
  }

  flush(): void {
    this.pending = false;
    const marked = this.marked;
    this.marked = new Set();
    for (const { parts, run } of this.watchers) if (parts.some((part) => marked.has(part))) run();
  }
}

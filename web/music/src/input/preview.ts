import type { Context } from "../actions.ts";

export class Preview {
  private readonly context: Context;
  private readonly run: (work: Promise<unknown>) => void;
  private readonly held = new Map<string, { readonly track: number; readonly key: number }>();

  constructor(context: Context, run: (work: Promise<unknown>) => void) {
    this.context = context;
    this.run = run;
  }

  press(source: string, key: number, velocity = this.context.model.view.velocity): void {
    const { track } = this.context.model;
    const before = this.held.get(source);
    if (!track || (before?.key === key && before.track === track.id)) return;
    this.release(source);
    this.held.set(source, { track: track.id, key });
    this.send(track.id, key, velocity);
  }

  release(source: string): void {
    const before = this.held.get(source);
    if (!before) return;
    this.held.delete(source);
    this.send(before.track, before.key, 0);
  }

  releaseAll(): void {
    for (const source of [...this.held.keys()]) this.release(source);
  }

  private send(track: number, key: number, velocity: number): void {
    this.run(this.context.api.request({ method: "transport.preview", params: { track, key, velocity } }));
  }
}

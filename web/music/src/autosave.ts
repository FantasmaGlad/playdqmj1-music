import type { Session } from "./engine/session.ts";
import type { ProjectStore } from "./project-store.ts";
import type { Model } from "./view/model.ts";

const QUIET_MS = 1_000;

export class Autosave {
  private readonly session: Session;
  private readonly model: Model;
  private readonly store: ProjectStore;
  private readonly failed: (error: unknown) => void;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(session: Session, model: Model, store: ProjectStore, failed: (error: unknown) => void) {
    this.session = session;
    this.model = model;
    this.store = store;
    this.failed = failed;
  }

  later(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.now(), QUIET_MS);
  }

  now(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const { model } = this;
    if (!model.song || (model.waiting !== null && !model.unsaved)) return;
    const { file } = this.session.request<{ file: string }>({ method: "song.save" });
    this.store.write("current", { file, unsaved: model.unsaved, opening: model.opening }).catch(this.failed);
  }

  pending(): boolean {
    return this.timer !== undefined;
  }
}

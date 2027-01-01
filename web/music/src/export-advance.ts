import { ExportTurns } from "./export-turns.ts";
import type { Files } from "./files.ts";
import type { Model } from "./view/model.ts";

const TURN_MS = 8;

export class ExportAdvance {
  private readonly model: Model;
  private readonly files: Files;
  private readonly turns = new ExportTurns(() => this.advance());
  private isAdvancing = false;

  constructor(model: Model, files: Files) {
    this.model = model;
    this.files = files;
  }

  begin(): void {
    if (this.isAdvancing || this.model.exported.state !== "running") return;
    this.isAdvancing = true;
    this.turns.next();
  }

  advance(): void {
    this.isAdvancing = true;
    const end = performance.now() + TURN_MS;
    do this.files.advanceExport();
    while (this.model.exported.state === "running" && !this.files.waits && performance.now() < end);
    this.model.refreshExport();
    this.isAdvancing = this.model.exported.state === "running" && !this.files.waits;
    if (this.isAdvancing) this.turns.next();
  }
}

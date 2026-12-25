import type { ExportStatus } from "./engine/contract.ts";
import type { Session } from "./engine/session.ts";
import { ExportFile } from "./export-file.ts";
import type { Model } from "./view/model.ts";

type FileKind = "rom" | "project";
type SavedFile = { name: string; bytes: number };
export type FileSystem = { choose(kind: FileKind): void; download(name: string, blob: Blob): void };

export class Files {
  private readonly session: Session;
  private readonly model: Model;
  private readonly system: FileSystem;
  private written: ExportFile | null = null;
  private lastExport: Blob | null = null;

  constructor(session: Session, model: Model, system: FileSystem) {
    this.session = session;
    this.model = model;
    this.system = system;
    session.on("export.changed", (params) => {
      const { state } = params as ExportStatus;
      if (state === "done") return;
      this.lastExport = null;
      this.written = state === "running" ? new ExportFile() : null;
    });
  }

  advanceExport(): void {
    this.session.stepExport((bytes, at) => this.written?.add(bytes, at));
  }

  choose(kind: FileKind): void {
    this.system.choose(kind);
  }

  exported(): Blob | null {
    const { state, mime = "" } = this.session.exportStatus();
    if (state === "done" && this.written) {
      this.lastExport = this.written.blob(mime);
      this.written = null;
    }
    return this.lastExport;
  }

  save(kind: "project" | "export"): SavedFile {
    if (kind === "export") return this.download(this.session.exportStatus().name ?? "", this.exported());
    const saved = this.saveProject({ title: this.model.song?.title ?? "", ...this.session.request<{ file: string }>({ method: "song.save" }) });
    this.model.savedRevision = this.model.song?.revision ?? null;
    return saved;
  }

  saveProject({ title, file }: { title: string; file: string }): SavedFile {
    return this.download(`${this.session.fileName(title)}.dqmj1-song.json`, new Blob([file], { type: "application/json" }));
  }

  private download(name: string, blob: Blob | null): SavedFile {
    if (!blob) return { name: "", bytes: 0 };
    this.system.download(name, blob);
    return { name, bytes: blob.size };
  }
}

export function browserFiles(document: Document, inputs: Record<FileKind, HTMLInputElement>): FileSystem {
  return {
    choose: (kind) => inputs[kind].click(),
    download: (name, blob) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
  };
}

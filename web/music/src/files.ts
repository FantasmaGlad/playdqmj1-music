import type { Session } from "./engine/session.ts";
import type { Model } from "./view/model.ts";

type FileKind = "rom" | "project";
type SavedFile = { name: string; bytes: number };
export type FileSystem = { choose(kind: FileKind): void; download(name: string, blob: Blob): void };

const LONGEST_NAME = 64;

export function fileName(title: string): string {
  const name = title.normalize("NFC").replace(/[\s\p{Cc}\p{Cf}<>:"/\\|?*]+/gu, " ").trim().slice(0, LONGEST_NAME).replace(/[\ud800-\udbff]$/, "").replace(/[. ]+$/, "");
  return name === "" ? "song" : name;
}

export class Files {
  private readonly session: Session;
  private readonly model: Model;
  private readonly system: FileSystem;
  private lastExport: Blob | null = null;
  private exportTitle = "";

  constructor(session: Session, model: Model, system: FileSystem) {
    this.session = session;
    this.model = model;
    this.system = system;
  }

  exportStarted(): void {
    this.forgetExport();
    this.exportTitle = this.model.song?.title ?? "";
  }

  forgetExport(): void {
    this.lastExport = null;
  }

  choose(kind: FileKind): void {
    this.system.choose(kind);
  }

  exported(): Blob | null {
    const bytes = this.session.takeExport();
    if (bytes) this.lastExport = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "audio/wav" });
    return this.lastExport;
  }

  save(kind: "project" | "export"): SavedFile {
    if (kind === "export") return this.download(`${fileName(this.exportTitle)}.wav`, this.exported());
    const saved = this.saveProject({ title: this.model.song?.title ?? "", ...this.session.request<{ file: string }>({ method: "song.save" }) });
    this.model.savedRevision = this.model.song?.revision ?? null;
    return saved;
  }

  saveProject({ title, file }: { title: string; file: string }): SavedFile {
    return this.download(`${fileName(title)}.dqmj1-song.json`, new Blob([file], { type: "application/json" }));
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

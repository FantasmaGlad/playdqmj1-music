import type { ExportStatus } from "./engine/contract.ts";
import type { SoundEncoder } from "./engine/encoder.ts";
import type { SoundBlock, SoundPart } from "./engine/encoder-protocol.ts";
import type { Session } from "./engine/session.ts";
import { ExportFile } from "./export-file.ts";
import type { Model } from "./view/model.ts";

type FileKind = "rom" | "project";
type SavedFile = { name: string; bytes: number };
type Encoding = { readonly encoder: SoundEncoder; readonly answered: () => void };
export type FileSystem = { choose(kind: FileKind): void; download(name: string, blob: Blob): void };

export class Files {
  private readonly session: Session;
  private readonly model: Model;
  private readonly system: FileSystem;
  private readonly encoding: Encoding;
  private isEncoding = false;
  private written: ExportFile | null = null;
  private lastExport: Blob | null = null;

  constructor(session: Session, model: Model, system: FileSystem, encoding: Encoding) {
    this.session = session;
    this.model = model;
    this.system = system;
    this.encoding = encoding;
    session.on("export.changed", (params) => {
      const { state } = params as ExportStatus;
      this.isEncoding = false;
      encoding.encoder.close();
      if (state === "done") return;
      this.lastExport = null;
      this.written = state === "running" ? new ExportFile() : null;
    });
  }

  get waits(): boolean {
    return this.isEncoding;
  }

  advanceExport(): void {
    const block = this.session.stepExport((bytes, at) => this.written?.add(bytes, at));
    if (block) void this.encode(block);
  }

  private async encode(block: SoundBlock): Promise<void> {
    const { written, encoding: { encoder, answered } } = this;
    this.isEncoding = true;
    const part = await encoder.encode(block).catch((error: unknown): SoundPart | null => {
      console.warn(error);
      return null;
    });
    if (written !== this.written) return;
    this.isEncoding = false;
    this.session.answerExport(part);
    answered();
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

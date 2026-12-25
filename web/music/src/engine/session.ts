import type { Call, ExportStatus, RomStatus } from "./contract.ts";
import { RequestError } from "./contract.ts";
import type { SoundBlock, SoundPart } from "./encoder-protocol.ts";

export type AudioMessage = { tag(): number; take_payload(): Uint8Array; free(): void };

export type ExportPiece = { at(): number | undefined; take_bytes(): Uint8Array; free(): void };

export type ExportBlock = {
  sample_rate(): number;
  channels(): number;
  bitrate(): number;
  is_variable(): boolean;
  is_first(): boolean;
  is_last(): boolean;
  take_samples(): Float32Array;
  free(): void;
};

export type Engine = {
  request(json: string): string;
  attach_rom(bytes: Uint8Array): string;
  take_audio(): AudioMessage | undefined;
  report_audio(words: Uint32Array): void;
  step_export(): boolean;
  take_export_piece(): ExportPiece | undefined;
  take_export_block(): ExportBlock | undefined;
  give_export_part(head: Uint8Array, sound: Uint8Array): void;
  refuse_export_block(): void;
  file_name(title: string): string;
  take_event(): string | undefined;
};

type Notification = { method: string; params: unknown };
type Response = { result?: unknown; error?: { code: number; message: string; data?: { reason?: string } } };
type Listener = (params: unknown) => void;

function soundOf(block: ExportBlock): SoundBlock {
  const settings = block.is_first() ? { sampleRate: block.sample_rate(), channels: block.channels(), bitrate: block.bitrate(), isVariable: block.is_variable() } : null;
  const sound = { settings, samples: block.take_samples() as SoundBlock["samples"], isLast: block.is_last() };
  block.free();
  return sound;
}

function resultOf(json: string): unknown {
  const { result, error } = JSON.parse(json) as Response;
  if (error) throw new RequestError(error.code, error.message, error.data?.reason ?? null);
  return result;
}

export class Session {
  private readonly engine: Engine;
  private readonly send: (message: AudioMessage) => void;
  private readonly listeners = new Map<string, Set<Listener>>();
  private nextId = 1;

  constructor(engine: Engine, send: (message: AudioMessage) => void) {
    this.engine = engine;
    this.send = send;
  }

  request<T = unknown>({ method, params }: Call): T {
    const id = this.nextId++;
    const json = this.engine.request(JSON.stringify({ jsonrpc: "2.0", id, method, ...(params && { params }) }));
    this.drain();
    return resultOf(json) as T;
  }

  attachRom(bytes: Uint8Array): RomStatus {
    const json = this.engine.attach_rom(bytes);
    this.drain();
    return resultOf(json) as RomStatus;
  }

  report(words: Uint32Array): void {
    this.engine.report_audio(words);
    this.drain();
  }

  stepExport(add: (bytes: Uint8Array, at: number | undefined) => void): SoundBlock | null {
    this.engine.step_export();
    for (let piece = this.engine.take_export_piece(); piece; piece = this.engine.take_export_piece()) {
      add(piece.take_bytes(), piece.at());
      piece.free();
    }
    const block = this.engine.take_export_block();
    this.drain();
    return block ? soundOf(block) : null;
  }

  answerExport(part: SoundPart | null): void {
    if (part) this.engine.give_export_part(part.head, part.sound);
    else this.engine.refuse_export_block();
    this.drain();
  }

  fileName(title: string): string {
    return this.engine.file_name(title);
  }

  exportStatus(): ExportStatus {
    return this.request<ExportStatus>({ method: "export.status" });
  }

  on(name: string, listener: Listener): () => void {
    const listeners = this.listeners.get(name) ?? new Set<Listener>();
    this.listeners.set(name, listeners.add(listener));
    return () => {
      listeners.delete(listener);
    };
  }

  emit(name: string, params: unknown): void {
    for (const listener of [...(this.listeners.get(name) ?? [])]) listener(params);
  }

  private drain(): void {
    for (let message = this.engine.take_audio(); message; message = this.engine.take_audio()) {
      this.send(message);
      message.free();
    }
    for (let event = this.engine.take_event(); event !== undefined; event = this.engine.take_event()) {
      const { method, params } = JSON.parse(event) as Notification;
      this.emit(method, params);
    }
  }
}

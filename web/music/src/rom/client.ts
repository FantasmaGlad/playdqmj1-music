import type { RomReply, RomRequest } from "./protocol.ts";

type Pending = { resolve: (reply: RomReply) => void; reject: (error: Error) => void };
type RequestBody = RomRequest extends infer Request ? (Request extends RomRequest ? Omit<Request, "id"> : never) : never;

export class RomClient {
  private readonly worker: Worker;
  private readonly pending = new Map<number, Pending>();
  private failure: Error | null = null;
  private nextId = 1;

  constructor(url: string) {
    this.worker = new Worker(url, { type: "module", name: "rom" });
    this.worker.addEventListener("message", ({ data }: MessageEvent<RomReply>) => {
      this.pending.get(data.id)?.resolve(data);
      this.pending.delete(data.id);
    });
    this.worker.addEventListener("error", (event) => this.fail(new Error(event.message || "the ROM worker stopped")));
    this.worker.addEventListener("messageerror", () => this.fail(new Error("unreadable reply of the ROM worker")));
  }

  async openCached(): Promise<Uint8Array | null> {
    const reply = await this.request({ kind: "open_cached" });
    return reply.kind === "rom" ? new Uint8Array(reply.bytes) : null;
  }

  async keep(file: Blob): Promise<void> {
    await this.request({ kind: "keep", file });
  }

  async discard(): Promise<void> {
    await this.request({ kind: "discard" });
  }

  private async request(body: RequestBody): Promise<RomReply> {
    if (this.failure) throw this.failure;
    const id = this.nextId++;
    const reply = await new Promise<RomReply>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, ...body });
    });
    if (reply.kind === "error") throw new Error(reply.detail);
    return reply;
  }

  private fail(error: Error): void {
    this.worker.terminate();
    this.failure = error;
    for (const { reject } of this.pending.values()) reject(error);
    this.pending.clear();
  }
}

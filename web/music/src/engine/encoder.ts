import type { EncoderReply, SoundBlock, SoundPart } from "./encoder-protocol.ts";

export type SoundEncoder = { encode(block: SoundBlock): Promise<SoundPart>; close(): void };

export class WorkerEncoder implements SoundEncoder {
  private readonly url: string;
  private worker: Worker | null = null;
  private pending = Promise.withResolvers<SoundPart>();

  constructor(url: string) {
    this.url = url;
  }

  async encode(block: SoundBlock): Promise<SoundPart> {
    this.pending = Promise.withResolvers<SoundPart>();
    this.worker ??= this.open();
    this.worker.postMessage(block, [block.samples.buffer]);
    return this.pending.promise;
  }

  close(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  private open(): Worker {
    const worker = new Worker(this.url, { type: "module", name: "encoder" });
    const heard = (settle: () => void): void => {
      if (worker === this.worker) settle();
    };
    const failed = (message: string) => (): void => {
      this.close();
      this.pending.reject(new Error(message));
    };
    worker.addEventListener("message", ({ data }: MessageEvent<EncoderReply>) => heard("failure" in data ? failed(data.failure) : () => this.pending.resolve(data)));
    worker.addEventListener("error", (event) => heard(failed(event.message || "the encoder cannot be loaded")));
    worker.addEventListener("messageerror", () => heard(failed("unreadable reply of the encoder")));
    return worker;
  }
}

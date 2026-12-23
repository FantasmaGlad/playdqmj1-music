import "./text-shim.ts";
import { initSync, WorkletPlayer } from "playdqmj1-music-worklet";
import type { SynthOptions } from "./synth-protocol.ts";
import { isSynthCommand, REPORTS_PER_SECOND, SYNTH_PROCESSOR } from "./synth-protocol.ts";

type ProcessorBase = { readonly port: MessagePort };
type WorkletScope = {
  readonly sampleRate: number;
  readonly AudioWorkletProcessor: new () => ProcessorBase;
  registerProcessor(name: string, processor: new (options: AudioWorkletNodeOptions) => ProcessorBase): void;
};

const scope = globalThis as unknown as WorkletScope;

class SynthProcessor extends scope.AudioWorkletProcessor {
  private readonly player: WorkletPlayer;
  private readonly memory: WebAssembly.Memory;
  private readonly reportInterval: number;
  private view = new Float32Array(0);
  private framesSinceReport = 0;

  constructor(options: AudioWorkletNodeOptions) {
    super();
    const { module } = options.processorOptions as SynthOptions;
    this.memory = initSync({ module }).memory;
    this.player = new WorkletPlayer(scope.sampleRate);
    this.reportInterval = Math.max(1, Math.round(scope.sampleRate / REPORTS_PER_SECOND));
    this.port.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (isSynthCommand(data)) this.player.apply(data.tag, data.payload);
    };
  }

  process(_inputs: Float32Array[][], [output]: Float32Array[][]): boolean {
    const [left, right] = output ?? [];
    if (!left || !right) return true;
    const frames = this.player.render(left.length);
    const pcm = this.output(frames);
    for (let i = 0; i < frames; i += 1) {
      left[i] = pcm[i * 2] ?? 0;
      right[i] = pcm[i * 2 + 1] ?? 0;
    }
    this.framesSinceReport += frames;
    if (this.framesSinceReport >= this.reportInterval) this.report();
    return true;
  }

  private output(frames: number): Float32Array {
    const start = this.player.output_ptr();
    const length = frames * 2;
    if (this.view.buffer !== this.memory.buffer || this.view.byteOffset !== start || this.view.length !== length) {
      this.view = new Float32Array(this.memory.buffer, start, length);
    }
    return this.view;
  }

  private report(): void {
    this.framesSinceReport = 0;
    const words = this.player.report();
    this.port.postMessage(words, [words.buffer]);
  }
}

scope.registerProcessor(SYNTH_PROCESSOR, SynthProcessor);

import type { AudioMessage } from "./session.ts";
import type { SynthCommand, SynthOptions } from "./synth-protocol.ts";
import { describe } from "../rom/protocol.ts";
import { FASTEST_OUTPUT_HZ, SYNTH_PROCESSOR } from "./synth-protocol.ts";

export type AudioAssets = { readonly scriptUrl: string; readonly moduleUrl: string };
export type AudioEvents = { report(words: Uint32Array): void; failed(error: SoundFailure): void };

export class SoundFailure extends Error {}

function openContext(): AudioContext {
  const context = new AudioContext({ latencyHint: "interactive" });
  if (context.sampleRate <= FASTEST_OUTPUT_HZ) return context;
  void context.close();
  return new AudioContext({ latencyHint: "interactive", sampleRate: FASTEST_OUTPUT_HZ });
}

export class AudioOutput {
  private readonly assets: AudioAssets;
  private readonly events: AudioEvents;
  private context: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private waiting: SynthCommand[] = [];
  private failure: SoundFailure | null = null;

  constructor(assets: AudioAssets, events: AudioEvents) {
    this.assets = assets;
    this.events = events;
  }

  send(message: AudioMessage): void {
    if (this.failure) return;
    const command: SynthCommand = { tag: message.tag(), payload: message.take_payload() };
    if (this.node) this.post(this.node, command);
    else this.waiting.push(command);
    this.context ??= this.open();
  }

  check(): void {
    if (this.failure) throw this.failure;
  }

  resume(): void {
    if (this.failure || !this.context || this.context.state === "running") return;
    this.context.resume().catch((error: unknown) => this.fail(error));
  }

  private post(node: AudioWorkletNode, command: SynthCommand): void {
    const { buffer } = command.payload;
    node.port.postMessage(command, buffer instanceof ArrayBuffer ? [buffer] : []);
  }

  private open(): AudioContext | null {
    try {
      const context = openContext();
      this.build(context).catch((error: unknown) => this.fail(error));
      return context;
    } catch (error) {
      queueMicrotask(() => this.fail(error));
      return null;
    }
  }

  private async build(context: AudioContext): Promise<void> {
    const [module] = await Promise.all([
      WebAssembly.compileStreaming(fetch(this.assets.moduleUrl)),
      context.audioWorklet.addModule(this.assets.scriptUrl),
    ]);
    const options: SynthOptions = { module };
    const node = new AudioWorkletNode(context, SYNTH_PROCESSOR, { numberOfInputs: 0, outputChannelCount: [2], processorOptions: options });
    node.port.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (data instanceof Uint32Array) this.events.report(data);
    };
    node.onprocessorerror = () => this.fail(new Error("the audio processor stopped"));
    node.connect(context.destination);
    for (const command of this.waiting) this.post(node, command);
    this.waiting = [];
    this.node = node;
  }

  private fail(error: unknown): void {
    if (this.failure) return;
    this.failure = new SoundFailure(describe(error));
    this.node = null;
    this.waiting = [];
    this.events.failed(this.failure);
  }
}

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import type { TestContext } from "node:test";
import { test } from "node:test";
import { AudioOutput, SoundFailure } from "../src/engine/audio.ts";
import { Session } from "../src/engine/session.ts";
import { isSynthCommand } from "../src/engine/synth-protocol.ts";
import { decodeUtf8 } from "../src/engine/text-shim.ts";
import { Studio } from "./engine/studio.ts";

type Sent = { readonly tag: number; readonly payload: Uint8Array };

const settle = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
const message = (tag: number, freed: number[] = []) => ({ tag: () => tag, take_payload: () => Uint8Array.of(tag), free: () => void freed.push(tag) });

function browserSound(context: TestContext, load: () => Promise<void>, refusal?: Error) {
  const sent: Sent[] = [];
  const nodes: { port: { postMessage(sent: Sent): void }; onprocessorerror: (() => void) | null }[] = [];
  class FakeContext {
    readonly sampleRate = 48_000;
    readonly state = "running";
    readonly destination = {};
    readonly audioWorklet = { addModule: load };

    constructor() {
      if (refusal) throw refusal;
    }
  }
  class FakeNode {
    readonly port = { onmessage: null, postMessage: (each: Sent): void => void sent.push(each) };
    onprocessorerror: (() => void) | null = null;

    constructor() {
      nodes.push(this);
    }

    connect(): void {}
  }
  const given = { AudioContext: FakeContext, AudioWorkletNode: FakeNode, fetch: async () => new Response() };
  const before = Object.keys(given).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  Object.assign(globalThis, given);
  context.mock.method(WebAssembly, "compileStreaming", async () => ({}));
  context.after(() => {
    for (const [name, value] of before) if (value) Object.defineProperty(globalThis, name, value); else Reflect.deleteProperty(globalThis, name);
  });
  const failures: string[] = [];
  const output = new AudioOutput({ scriptUrl: "/a.js", moduleUrl: "/a.wasm" }, { report: () => undefined, failed: ({ message: cause }) => void failures.push(cause) });
  return { output, sent, nodes, failures };
}

test("the commands sent before the sound opens reach it in their order", async (context) => {
  const { output, sent } = browserSound(context, async () => undefined);
  for (const tag of [1, 2]) output.send(message(tag));
  await settle();
  output.send(message(3));
  assert.deepEqual(sent.map(({ tag, payload }) => [tag, ...payload]), [[1, 1], [2, 2], [3, 3]]);
});

test("a sound that fails is told once, and says so again when it is asked to play", async (context) => {
  const absent = browserSound(context, async () => { throw new Error("no script"); });
  absent.output.check();
  absent.output.send(message(1));
  await settle();
  absent.output.send(message(2));
  await settle();
  assert.deepEqual(absent.failures, ["no script"]);
  assert.throws(() => absent.output.check(), SoundFailure);
  const stopped = browserSound(context, async () => undefined);
  stopped.output.send(message(1));
  await settle();
  stopped.nodes[0]?.onprocessorerror?.();
  assert.deepEqual(stopped.failures, ["the audio processor stopped"]);
  const refused = browserSound(context, async () => undefined, new Error("no device"));
  refused.output.send(message(1));
  await settle();
  assert.deepEqual(refused.failures, ["no device"]);
});

test("a message to the sound is freed once it is sent", () => {
  const freed: number[] = [];
  const studio = new Studio();
  const waiting = [message(1, freed), message(2, freed)];
  studio.take_audio = () => waiting.shift();
  const seen: number[] = [];
  new Session(studio, (each) => { seen.push(each.tag()); assert.ok(!freed.includes(each.tag())); }).request({ method: "transport.play" });
  assert.deepEqual([seen, freed], [[1, 2], [1, 2]]);
});

test("the processor plays the left and the right of the engine on their sides", async () => {
  const processors = new Map<string, new (options: object) => { process(inputs: [], outputs: Float32Array[][]): boolean; port: { onmessage(event: object): void } }>();
  const applied: number[] = [];
  const memory = new WebAssembly.Memory({ initial: 1 });
  class FakePlayer {
    apply = (tag: number): void => void applied.push(tag);
    output_ptr = (): number => 16;
    report = (): Uint32Array => new Uint32Array(1);
    render(frames: number): number {
      const pcm = new Float32Array(memory.buffer, 16, frames * 2);
      for (let frame = 0; frame < frames; frame += 1) pcm.set([frame + 1, -frame - 1], frame * 2);
      return frames;
    }
  }
  const scope = {
    sampleRate: 48_000,
    AudioWorkletProcessor: class { readonly port = { onmessage: null, postMessage: () => undefined }; },
    registerProcessor: (name: string, processor: never) => void processors.set(name, processor),
    FakeWorklet: { WorkletPlayer: FakePlayer, initSync: () => ({ memory }) },
  };
  Object.assign(globalThis, scope);
  const source = "export const { WorkletPlayer, initSync } = globalThis.FakeWorklet;";
  const hooks = registerHooks({
    resolve: (name, context, next) => (name === "playdqmj1-music-worklet" ? { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true } : next(name, context)),
  });
  await import("../src/engine/worklet.ts");
  hooks.deregister();
  const Processor = processors.get("music-synth") ?? assert.fail("no processor");
  const processor = new Processor({ processorOptions: { module: {} } });
  const [left, right] = [new Float32Array(3), new Float32Array(3)];
  assert.equal(processor.process([], [[left, right]]), true);
  assert.deepEqual([[...left], [...right]], [[1, 2, 3], [-1, -2, -3]]);
  for (const data of [{ tag: 4, payload: new Uint8Array(1) }, { tag: 256, payload: new Uint8Array(1) }, "play"]) processor.port.onmessage({ data });
  assert.deepEqual(applied, [4]);
  for (const name of Object.keys(scope)) Reflect.deleteProperty(globalThis, name);
});

test("only a tag of one byte with its bytes is a command", () => {
  for (const value of [null, 1, { tag: 1 }, { tag: -1, payload: new Uint8Array() }, { tag: 1.5, payload: new Uint8Array() }]) assert.equal(isSynthCommand(value), false);
});

test("the text decoder of the sound reads UTF-8 as the browser does, and never invents a letter", () => {
  const points = [0, 0x7f, 0x80, 0x7ff, 0x800, 0x3042, 0xd7ff, 0xe000, 0xfffd, 0xffff, 0x10000, 0x1f600, 0x10ffff];
  for (const point of points) assert.equal(decodeUtf8(new TextEncoder().encode(String.fromCodePoint(point))), String.fromCodePoint(point));
  const refused = [[0xf5, 0x80, 0x80], [0xff, 0x80, 0x80], [0xf8, 0x88, 0x80], [0xc0, 0x80], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xe3, 0x81], [0x80]];
  for (const bytes of refused) assert.match(decodeUtf8(Uint8Array.from(bytes)), /^\ufffd+$/u, String(bytes));
});

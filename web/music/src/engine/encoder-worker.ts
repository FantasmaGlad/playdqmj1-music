import init, { Mp3Encoder } from "playdqmj1-music-mp3";
import moduleUrl from "playdqmj1-music-mp3-binary";
import { describe } from "../rom/protocol.ts";
import type { EncoderReply, SoundBlock, SoundPart } from "./encoder-protocol.ts";
import { isSoundBlock } from "./encoder-protocol.ts";

type WorkerScope = {
  addEventListener(type: "message", listener: (event: MessageEvent<unknown>) => void): void;
  postMessage(message: EncoderReply, transfer: Transferable[]): void;
};

const scope = globalThis as unknown as WorkerScope;
let encoder: Mp3Encoder | null = null;

async function encoded({ settings, samples, isLast }: SoundBlock): Promise<SoundPart> {
  if (settings) {
    await init({ module_or_path: moduleUrl });
    encoder?.free();
    encoder = null;
    encoder = Mp3Encoder.open(settings.sampleRate, settings.channels, settings.bitrate, settings.isVariable);
  }
  if (!encoder) throw new Error("a block came before the settings of its sound");
  const part = encoder.encode(samples, isLast);
  const [head, sound] = [part.take_head(), part.take_sound()] as [SoundPart["head"], SoundPart["sound"]];
  part.free();
  return { head, sound };
}

scope.addEventListener("message", ({ data, origin }) => {
  if (origin !== "" || !isSoundBlock(data)) {
    console.error("the encoder rejected a message");
    return;
  }
  encoded(data).then(
    (part) => scope.postMessage(part, [part.head.buffer, part.sound.buffer]),
    (error: unknown) => scope.postMessage({ failure: describe(error) }, []),
  );
});

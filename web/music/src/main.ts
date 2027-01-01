import init, { Studio } from "playdqmj1-music-wasm";
import wasmUrl from "playdqmj1-music-wasm-binary";
import workletWasmUrl from "playdqmj1-music-worklet-binary";
import { textOf } from "../locales/index.ts";
import { fill } from "../locales/text.ts";
import { ANNOUNCEMENT } from "./api.ts";
import { Notice } from "./notice.ts";
import { describe } from "./rom/protocol.ts";
import { find } from "./ui/dom.ts";
import { Workshop } from "./workshop.ts";

const ASSETS = { audio: { scriptUrl: AUDIO_WORKLET_URL, moduleUrl: workletWasmUrl }, romWorkerUrl: ROM_WORKER_URL, encoderWorkerUrl: ENCODER_WORKER_URL };

const root = find(document, "studio", HTMLElement);
const language = document.documentElement.lang;
try {
  await init({ module_or_path: wasmUrl });
  const opening = Promise.withResolvers<void>();
  const workshop = new Workshop(root, new Studio(), ASSETS, language, opening.promise);
  window.playdqmj1Music = workshop.api;
  window.dispatchEvent(new Event(ANNOUNCEMENT));
  workshop.start().then(opening.resolve, opening.reject);
  await opening.promise;
  root.dataset["ready"] = "true";
} catch (error) {
  console.error(error);
  new Notice(root).say(fill(textOf(language).engine_failed, { cause: describe(error) }));
}

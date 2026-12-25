import type * as BuiltEngine from "../../engine/playdqmj1_music_wasm.js";
import type * as BuiltWorklet from "../../engine/playdqmj1_music_worklet.js";
import type * as BuiltEncoder from "../../engine/playdqmj1_music_mp3.js";
import type * as Engine from "playdqmj1-music-wasm";
import type * as Encoder from "playdqmj1-music-mp3";
import type * as Worklet from "playdqmj1-music-worklet";

export type Checked<Built extends Written, Written> = Built;
export type Signatures = [
  Checked<typeof BuiltEngine.Studio, typeof Engine.Studio>,
  Checked<BuiltEngine.AudioMessage, Engine.AudioMessage>,
  Checked<typeof BuiltEngine.default, typeof Engine.default>,
  Checked<BuiltEngine.ExportBlock, Engine.ExportBlock>,
  Checked<typeof BuiltEncoder.Mp3Encoder, typeof Encoder.Mp3Encoder>,
  Checked<BuiltEncoder.Mp3Part, Encoder.Mp3Part>,
  Checked<typeof BuiltWorklet.WorkletPlayer, typeof Worklet.WorkletPlayer>,
  Checked<typeof BuiltWorklet.initSync, typeof Worklet.initSync>,
];

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { MUSIC } from "../site.ts";
import type { SoundEncoder } from "../src/engine/encoder.ts";
import type { SoundPart } from "../src/engine/encoder-protocol.ts";
import type { Engine } from "../src/engine/session.ts";
import { MAX_STEP } from "../src/view/view.ts";
import type { Bench } from "./bench.ts";
import { bench } from "./bench.ts";
import { syntheticRom } from "./browser/rom.ts";
import { FakeBrowser } from "./storage.ts";

export type ModuleName = "playdqmj1-music-wasm" | "playdqmj1-music-worklet" | "playdqmj1-music-mp3";

export function built(name: ModuleName | `${ModuleName}-binary`): string {
  const path = join(MUSIC.folder, MUSIC.modules?.[name] ?? "");
  assert.ok(existsSync(path), `${path} is absent: build the engine modules first, with scripts/build-wasm.sh`);
  return path;
}

export const binary = (name: ModuleName): Buffer => readFileSync(built(`${name}-binary`));
export const load = async (name: ModuleName): Promise<Record<string, unknown>> => (await import(pathToFileURL(built(name)).href)) as Record<string, unknown>;

export async function realEngine(): Promise<Engine> {
  const { default: init, Studio } = (await load("playdqmj1-music-wasm")) as { default: (options: { module_or_path: Buffer }) => Promise<unknown>; Studio: new () => Engine };
  await init({ module_or_path: binary("playdqmj1-music-wasm") });
  return new Studio();
}

export async function realEncoder(): Promise<SoundEncoder> {
  type Encoder = { free(): void; encode(samples: Float32Array, isLast: boolean): { take_head(): SoundPart["head"]; take_sound(): SoundPart["sound"] } };
  type Module = { default: (options: { module_or_path: Buffer }) => Promise<unknown>; Mp3Encoder: { open(...settings: readonly [number, number, number, boolean]): Encoder } };
  const { default: init, Mp3Encoder } = (await load("playdqmj1-music-mp3")) as Module;
  await init({ module_or_path: binary("playdqmj1-music-mp3") });
  let encoder: Encoder | null = null;
  return {
    encode: async ({ settings, samples, isLast }) => {
      if (settings) {
        encoder?.free();
        encoder = Mp3Encoder.open(settings.sampleRate, settings.channels, settings.bitrate, settings.isVariable);
      }
      const part = encoder?.encode(samples, isLast) ?? assert.fail("no settings");
      return { head: part.take_head(), sound: part.take_sound() };
    },
    close: () => undefined,
  };
}

export async function realBench(game: boolean): Promise<Bench> {
  const made = await bench(new FakeBrowser().tab(), await realEngine());
  if (!game) return made;
  await made.api.loadRom(new Blob([syntheticRom(64) as Uint8Array<ArrayBuffer>]));
  await made.api.request({ method: "song.open_game", params: { id: made.model.songs[0]?.id ?? -1 } });
  return made;
}

const stored = (file: string) => ({ title: "Kept", file, unsaved: true, opening: { from: "new", lost: 0 }, changed: 1 });
const OLDER = JSON.stringify({ format: "playdqmj1-song", version: 1 });
const fromTheRom = (id: number): string => JSON.stringify({ format: "playdqmj1-song", version: 2, title: "Kept", bank: { source: "rom", region: "EUR", id, sequence: null }, player: { volume: 127, voice_priority: 64, voices: 65_535 }, tracks: [] });

export async function pageBench(): Promise<Bench> {
  const browser = new FakeBrowser();
  const other = await bench(browser.tab(), await realEngine());
  await other.api.request({ method: "song.rename", params: { title: "Held" } });
  other.autosave.now();
  browser.records.set("damaged", { ...stored("{}"), file: 1 });
  browser.records.set("older", stored(OLDER));
  browser.records.set("of-the-rom", stored(fromTheRom(0)));
  browser.records.set("of-no-bank", stored(fromTheRom(9)));
  const made = await bench(browser.tab(), await realEngine());
  const { file } = await made.api.request<{ file: string }>({ method: "song.save" });
  browser.records.set("ready", stored(file));
  return made;
}

export type Refusal = { readonly method: string; readonly code: number; readonly reason: string; readonly params: Record<string, unknown>; readonly needsRom?: boolean };

const [REFUSED, WRONG] = [-32_000, -32_602];
const refusal = (method: string, code: number, reason: string, params: Record<string, unknown>, needsRom = false): Refusal => ({ method, code, reason, params, needsRom });

export const PAGE_REFUSALS: readonly Refusal[] = [
  refusal("view.set", WRONG, "out_of_range", { left: -1 }),
  refusal("clipboard.paste", WRONG, "out_of_range", { at: -1 }),
  refusal("clipboard.paste", REFUSED, "out_of_range", { at: MAX_STEP }),
  refusal("rom.load", WRONG, "out_of_range", { file: 1 }),
  refusal("rom.load", REFUSED, "invalid_file", { file: new Blob(["zz"]) }),
  refusal("project.open", WRONG, "out_of_range", { id: 1 }),
  refusal("project.open", REFUSED, "out_of_range", { id: "of-no-bank" }, true),
  refusal("project.open", REFUSED, "unknown_song", { id: "absent" }),
  refusal("project.open", REFUSED, "invalid_file", { id: "damaged" }),
  refusal("project.open", REFUSED, "other_version", { id: "older" }),
  refusal("project.open", REFUSED, "no_rom", { id: "of-the-rom" }),
  refusal("project.open", REFUSED, "in_use", { id: "song-1" }),
  refusal("project.save", WRONG, "out_of_range", { id: 1 }),
  refusal("project.save", REFUSED, "unknown_song", { id: "absent" }),
  refusal("project.delete", WRONG, "out_of_range", { id: 1 }),
  refusal("project.delete", REFUSED, "in_use", { id: "song-1" }),
  refusal("file.choose", WRONG, "out_of_range", { kind: "other" }),
  refusal("file.save", WRONG, "out_of_range", { kind: "other" }),
];

export const ENGINE_REFUSALS: readonly Refusal[] = [
  refusal("song.open_game", REFUSED, "no_rom", { id: 0 }),
  refusal("song.open_game", REFUSED, "unknown_song", { id: 9 }, true),
  refusal("song.open", REFUSED, "invalid_file", { file: "{}" }),
  refusal("song.open", REFUSED, "other_version", { file: OLDER }),
  refusal("song.rename", REFUSED, "out_of_range", { title: "\u0007" }),
  refusal("track.update", REFUSED, "unknown_track", { track: 99 }),
  refusal("transport.play", REFUSED, "out_of_range", { from: -1 }),
  refusal("export.start", REFUSED, "unsupported", { format: "midi", sample_rate: 48_000, loops: 1, fade_seconds: 0 }),
];

export async function refusingBench({ needsRom = false }: Refusal): Promise<Bench> {
  const made = await pageBench();
  const { api, model } = made;
  if (needsRom) await api.loadRom(new Blob([syntheticRom(64) as Uint8Array<ArrayBuffer>]));
  const [note] = await api.request<{ id: number }[]>({ method: "note.add", params: { track: model.track?.id, notes: [{ at: 0, key: 60, velocity: 90, length: 24 }] } });
  await api.request({ method: "view.set", params: { selection: [note?.id ?? -1] } });
  await api.request({ method: "clipboard.copy" });
  return made;
}

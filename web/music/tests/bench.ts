import type { Context } from "../src/actions.ts";
import { newSong } from "../src/actions.ts";
import type { Api } from "../src/api.ts";
import { pageApi } from "../src/api.ts";
import { Autosave, OPENINGS } from "../src/autosave.ts";
import type { Call } from "../src/engine/contract.ts";
import type { SoundEncoder } from "../src/engine/encoder.ts";
import type { Engine } from "../src/engine/session.ts";
import { Session } from "../src/engine/session.ts";
import type { FileSystem } from "../src/files.ts";
import { Files } from "../src/files.ts";
import { pageMethods } from "../src/page-methods.ts";
import { RomLoader } from "../src/rom/loader.ts";
import { TEXTS } from "../locales/index.ts";
import { Frame } from "../src/view/frame.ts";
import { Model } from "../src/view/model.ts";
import { FakeBrowser } from "./storage.ts";
import { Studio } from "./engine/studio.ts";

export const ROM = Uint8Array.from("FAKE ROM", (char) => char.charCodeAt(0));

export type Bench = {
  readonly session: Session;
  readonly model: Model;
  readonly api: Api;
  readonly context: Context;
  readonly calls: Call[];
  readonly chosen: string[];
  readonly said: string[];
  readonly downloads: { name: string; blob: Blob }[];
  readonly kept: Blob[];
  readonly autosave: Autosave;
  readonly finishExport: () => void;
  readonly finishEncoding: () => Promise<void>;
};

const LONGEST_ENCODING = 100_000;
const NO_ENCODER: SoundEncoder = { encode: () => Promise.reject(new Error("no encoder")), close: () => undefined };

export async function bench(tab = new FakeBrowser().tab(), engine: Engine = new Studio(), encoder = NO_ENCODER): Promise<Bench> {
  const calls: Call[] = [];
  const chosen: string[] = [];
  const said: string[] = [];
  const downloads: Bench["downloads"] = [];
  const kept: Blob[] = [];
  const session = new Session(engine, () => undefined);
  const model = new Model(session, new Frame(() => undefined));
  const system: FileSystem = { choose: (kind) => chosen.push(kind), download: (name, blob) => downloads.push({ name, blob }) };
  const files = new Files(session, model, system, { encoder, answered: () => undefined });
  const store = { openCached: async () => null, keep: async (file: Blob) => void kept.push(file), discard: async () => void kept.splice(0) };
  const roms = new RomLoader(session, store, {
    reading: () => undefined,
    opened: (rom) => model.setRom(rom),
    notKept: () => undefined,
    storedFailed: () => undefined,
    forgotten: () => undefined,
  });
  const autosave = new Autosave(session, model, {
    ...tab,
    open: ({ file, unsaved, opening }) => {
      session.request({ method: "song.open", params: { file } });
      model.opening = opening;
      model.savedRevision = unsaved ? null : (model.song?.revision ?? null);
    },
  });
  const api = pageApi(session, pageMethods({ model, session, files, roms, projects: autosave }), {
    before: (method) => autosave.before(method),
    after: (method) => {
      if (method in OPENINGS) model.savedRevision = model.song?.revision ?? null;
      autosave.after(method);
    },
  });
  const recorded = { request: <T>(call: Call): Promise<T> => { calls.push(call); return api.request<T>(call); }, on: api.on };
  const context: Context = { api: recorded, model, text: TEXTS.en, say: (text) => void said.push(text), gridSize: () => ({ width: 960, height: 420 }) };
  for (const call of newSong(context)) session.request(call);
  model.savedRevision = model.song?.revision ?? null;
  autosave.begin();
  const finishExport = (): void => {
    while (model.exported.state === "running") files.advanceExport();
  };
  const finishEncoding = async (): Promise<void> => {
    for (let turn = 0; model.exported.state === "running"; turn += 1) {
      if (turn > LONGEST_ENCODING) throw new Error("the export waits for its encoder without end");
      if (!files.waits) files.advanceExport();
      await new Promise(setImmediate);
      model.refreshExport();
    }
  };
  return { session, model, api, context, calls, chosen, said, downloads, kept, autosave, finishExport, finishEncoding };
}

export async function gameBench(song = 1): Promise<Bench> {
  const made = await bench();
  await made.api.loadRom(ROM.buffer);
  await made.api.request({ method: "song.open_game", params: { id: song } });
  return made;
}

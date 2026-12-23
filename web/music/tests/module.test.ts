import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { basename, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { LANGUAGES } from "../../shared/languages.ts";
import { MUSIC } from "../site.ts";
import type { ActionName } from "../src/actions.ts";
import { ACTIONS } from "../src/actions.ts";
import type { MethodHelp, Song, Transport } from "../src/engine/contract.ts";
import { RequestError } from "../src/engine/contract.ts";
import type { AudioMessage, Engine } from "../src/engine/session.ts";
import { Session } from "../src/engine/session.ts";
import type { FieldName } from "../src/fields.ts";
import { FIELDS } from "../src/fields.ts";
import { SHORTCUTS } from "../src/shortcuts.ts";
import type { Bench } from "./bench.ts";
import { bench } from "./bench.ts";
import { syntheticRom } from "./browser/rom.ts";
import { faultOfResult, METHOD_NAMES } from "./engine/contract.ts";
import { FakeBrowser } from "./storage.ts";

type ModuleName = "playdqmj1-music-wasm" | "playdqmj1-music-worklet";

function built(name: ModuleName | `${ModuleName}-binary`): string {
  const path = join(MUSIC.folder, MUSIC.modules?.[name] ?? "");
  assert.ok(existsSync(path), `${path} is absent: build the engine modules first, with scripts/build-wasm.sh`);
  return path;
}

const binary = (name: ModuleName): Buffer => readFileSync(built(`${name}-binary`));
const load = async (name: ModuleName): Promise<Record<string, unknown>> => (await import(pathToFileURL(built(name)).href)) as Record<string, unknown>;

async function realEngine(): Promise<Engine> {
  const { default: init, Studio } = (await load("playdqmj1-music-wasm")) as { default: (options: { module_or_path: Buffer }) => Promise<unknown>; Studio: new () => Engine };
  await init({ module_or_path: binary("playdqmj1-music-wasm") });
  return new Studio();
}

async function realBench(game: boolean): Promise<Bench> {
  const made = await bench(new FakeBrowser().tab(), await realEngine());
  if (!game) return made;
  await made.api.loadRom(new Blob([syntheticRom(64) as Uint8Array<ArrayBuffer>]));
  await made.api.request({ method: "song.open_game", params: { id: made.model.songs[0]?.id ?? -1 } });
  return made;
}

function writtenMethods(name: ModuleName): Map<string, string[]> {
  const types = readFileSync(join(MUSIC.folder, "types/engine-modules.d.ts"), "utf8");
  const block = types.split(/^declare module /m).find((each) => each.startsWith(`"${name}" {`)) ?? "";
  return new Map([...block.matchAll(/export class (\w+) \{([^}]*)\}/g)].map(([, kind = "", body = ""]) => [kind, [...body.matchAll(/^ {4}(\w+)\(([^)]*)\)/gm)].map(([, method = "", given = ""]) => `${method} ${given === "" ? 0 : given.split(",").length}`)]));
}

test("the modules that the site publishes have the methods that the page is written for", async () => {
  for (const name of ["playdqmj1-music-wasm", "playdqmj1-music-worklet"] as const) {
    const module = await load(name);
    const exported = new Set(WebAssembly.Module.exports(new WebAssembly.Module(binary(name) as Uint8Array<ArrayBuffer>)).map((each) => each.name));
    const written = writtenMethods(name);
    assert.ok(written.size > 0);
    for (const [kind, methods] of written) {
      const { prototype } = module[kind] as { prototype: Record<string, unknown> };
      for (const signature of methods.filter((each) => !each.startsWith("constructor "))) {
        const [method = "", count] = signature.split(" ");
        assert.equal(typeof prototype[method], "function", `${name}: ${kind}.${method}`);
        assert.equal((prototype[method] as () => void).length, Number(count), `${name}: ${kind}.${method}`);
        assert.ok(exported.has(method === "free" ? `__wbg_${kind.toLowerCase()}_free` : `${kind.toLowerCase()}_${method}`), `${name}: ${kind}.${method} in the binary`);
      }
    }
  }
});

test("the engine describes the methods of its contract, and no other", async () => {
  const session = new Session(await realEngine(), () => undefined);
  const described = session.request<MethodHelp[]>({ method: "describe" });
  assert.deepEqual(described.map(({ name }) => name).sort(), [...METHOD_NAMES].sort());
});

test("the licenses of what the modules link are listed, and each one is there", () => {
  const folder = join(MUSIC.folder, "public/licenses");
  assert.ok(existsSync(join(folder, "index.html")), "the licenses are absent: build the engine modules first, with scripts/build-wasm.sh");
  const page = readFileSync(join(folder, "index.html"), "utf8");
  const linked = [...page.matchAll(/href="([^"]+)"/g)].map(([, path = ""]) => path);
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && entry.parentPath !== folder);
  assert.deepEqual(linked.sort(), files.map(({ name, parentPath }) => `${basename(parentPath)}/${name}`).sort());
  assert.ok(linked.some((path) => path.startsWith("wasm-bindgen-")));
  assert.match(page, /<meta name="robots" content="noindex">/);
  for (const language of LANGUAGES) assert.ok(MUSIC.content(language).includes('<a href="/licenses/">'));
});

const NOT_SHAPED = (error: unknown): boolean => error instanceof RequestError && error.code === -32602;

async function answered(made: Bench, what: string, work: () => Promise<unknown>): Promise<void> {
  await work().catch((error: unknown) => {
    if (!(error instanceof RequestError) || NOT_SHAPED(error) || error.reason === "out_of_range") assert.fail(`${what}: ${String(error)}, after ${JSON.stringify(made.calls.at(-1))}`);
  });
}

test("the engine takes every request that the buttons, the fields and the keys send", async () => {
  for (const game of [false, true]) {
    for (const [name, action] of Object.entries(ACTIONS) as [ActionName, (typeof ACTIONS)[ActionName]][]) {
      const made = await realBench(game);
      const track = made.model.song?.tracks[0]?.id ?? -1;
      await made.api.request({ method: "note.add", params: { track, notes: [{ at: 0, key: 60, velocity: 90, length: 24 }] } });
      await made.api.request({ method: "view.set", params: { selection: made.model.notesOf(track).slice(0, 2).map(({ id }) => id) } });
      await made.api.request({ method: "clipboard.copy" });
      made.model.replacement = [{ method: "song.new", params: { title: "Next", bank: { source: "console" } } }];
      if (name === "end_here") await made.api.request({ method: "view.set", params: { cursor_at: made.model.song?.steps ?? 0 } });
      const target = { open_song: 0, quality: 2, beats: 3 }[name as string] ?? track;
      await answered(made, name, () => action.run(made.context, target));
    }
    const values: Partial<Record<FieldName, string>> = { title: "Air", tempo: "140", volume: "50", track_name: "Bass", instrument: "1", velocity: "90" };
    for (const [name, value] of Object.entries(values) as [FieldName, string][]) {
      const made = await realBench(game);
      await answered(made, name, () => FIELDS[name].write(made.context, value, made.model.song?.tracks[0]?.id ?? -1));
    }
    for (const { help, keys, run } of SHORTCUTS) {
      const made = await realBench(game);
      const key = keys.split(", ")[0]?.split("+").at(-1) ?? "";
      const press = { code: "", key: { Up: "ArrowUp", Down: "ArrowDown", Left: "ArrowLeft", Right: "ArrowRight" }[key] ?? key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
      await answered(made, help, () => run(made.context, press));
    }
  }
});

test("the page reads what the engine answers: its songs, its instruments, its limits", async () => {
  const { api, model } = await realBench(true);
  assert.deepEqual([model.rom.region, model.songs.length, model.song?.bank.source], ["EUR", 1, "rom"]);
  assert.equal(model.song && model.instrumentsOf(model.song).length, 1);
  assert.ok(model.notesOf(model.track?.id ?? -1).length > 100);
  model.refreshBudget();
  for (const [method, answer] of [["song.get", model.song], ["transport.status", model.transport], ["budget.get", model.budget], ["export.status", model.exported]] as const) {
    if (answer !== null) assert.equal(faultOfResult(method, answer), null, method);
  }
  const { file } = await api.request<{ file: string }>({ method: "song.save" });
  await api.request({ method: "song.open", params: { file } });
  assert.equal(model.song?.bank.source, "rom");
});

type Processor = { process(inputs: [], outputs: Float32Array[][]): boolean; readonly port: { onmessage(event: { data: object }): void } };

async function realSound(heard: (words: Uint32Array) => void): Promise<Processor> {
  const registered = new Map<string, new (options: object) => Processor>();
  const scope = {
    sampleRate: 48_000,
    AudioWorkletProcessor: class { readonly port = { onmessage: null, postMessage: heard }; },
    registerProcessor: (name: string, processor: new (options: object) => Processor) => void registered.set(name, processor),
  };
  Object.assign(globalThis, scope);
  const url = pathToFileURL(built("playdqmj1-music-worklet")).href;
  const hooks = registerHooks({ resolve: (name, context, next) => (name === "playdqmj1-music-worklet" ? { url, shortCircuit: true } : next(name, context)) });
  await import("../src/engine/worklet.ts");
  hooks.deregister();
  const Synth = registered.get("music-synth") ?? assert.fail("no processor");
  const module = new WebAssembly.Module(binary("playdqmj1-music-worklet") as Uint8Array<ArrayBuffer>);
  return new Synth({ processorOptions: { module } });
}

test("the orders of the engine sound in the worklet, each on its side, and its report comes back", async () => {
  const reports: Uint32Array[] = [];
  const processor = await realSound((words) => void reports.push(words));
  const send = (message: AudioMessage): void => processor.port.onmessage({ data: { tag: message.tag(), payload: message.take_payload() } });
  const session = new Session(await realEngine(), send);
  const render = (seconds: number): [number, number] => {
    const peaks: [number, number] = [0, 0];
    for (let frames = 0; frames < seconds * 48_000; frames += 128) {
      const sides = [new Float32Array(128), new Float32Array(128)];
      assert.equal(processor.process([], [sides]), true);
      sides.forEach((side, index) => { peaks[index as 0 | 1] = Math.max(peaks[index as 0 | 1], ...side.map(Math.abs)); });
      for (const words of reports.splice(0)) session.report(words);
    }
    return peaks;
  };
  session.request({ method: "song.new", params: { title: "", bank: { source: "console" } } });
  const track = session.request<Song["tracks"][number]>({ method: "track.add", params: { name: "Track 1", program: 0 } }).id;
  session.request({ method: "note.add", params: { track, notes: [{ at: 0, key: 60, velocity: 127, length: 480 }] } });
  assert.deepEqual(render(0.1), [0, 0]);
  for (const [pan, loud] of [[0, 0], [127, 1]] as const) {
    session.request({ method: "setting.set", params: { track, at: 0, name: "pan", value: pan } });
    session.request({ method: "transport.play", params: { from: 0 } });
    render(0.2);
    const peaks = render(0.2);
    assert.ok(peaks[loud] > 0.01 && peaks[loud] > 10 * peaks[1 - loud as 0 | 1], `pan ${pan}: ${String(peaks)}`);
    const playing = session.request<Transport>({ method: "transport.status" });
    assert.ok(playing.at > 0);
    assert.deepEqual(playing.voices.map(({ track: of, key }) => [of, key]), [[track, 60]]);
    session.request({ method: "transport.stop" });
    render(1);
    assert.deepEqual(session.request<Transport>({ method: "transport.status" }).voices.filter(({ level }) => level > 0), []);
  }
  session.request({ method: "transport.preview", params: { track, key: 72, velocity: 100 } });
  assert.ok(Math.max(...render(0.2)) > 0.01);
  assert.deepEqual(session.request<Transport>({ method: "transport.status" }).voices.map(({ key }) => key), [72]);
  session.request({ method: "transport.preview", params: { track, key: 72, velocity: 0 } });
  render(1);
  assert.deepEqual(session.request<Transport>({ method: "transport.status" }).voices.filter(({ level }) => level > 0), []);
});

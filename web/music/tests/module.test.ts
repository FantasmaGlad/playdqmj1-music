import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { basename, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { LANGUAGES } from "../../shared/languages.ts";
import { ENGINE_COMMANDS, ERRORS, EVENTS, EXPORTS, PAGE_COMMANDS, REASONS, SHAPES, VERSION } from "../docs/commands.ts";
import { openrpc } from "../docs/standards.ts";
import { MUSIC } from "../site.ts";
import type { ActionName } from "../src/actions.ts";
import { ACTIONS } from "../src/actions.ts";
import type { MethodHelp, Song, Transport } from "../src/engine/contract.ts";
import { RequestError } from "../src/engine/contract.ts";
import type { AudioMessage } from "../src/engine/session.ts";
import { Session } from "../src/engine/session.ts";
import type { FieldName } from "../src/fields.ts";
import { FIELDS } from "../src/fields.ts";
import { SHORTCUTS } from "../src/shortcuts.ts";
import type { Bench } from "./bench.ts";
import { bench } from "./bench.ts";
import { syntheticRom } from "./browser/rom.ts";
import { faultOfResult, METHOD_NAMES } from "./engine/contract.ts";
import type { ModuleName } from "./real.ts";
import { binary, built, ENGINE_REFUSALS, load, PAGE_REFUSALS, pageBench, realBench, realEncoder, realEngine, refusingBench } from "./real.ts";

function writtenMethods(name: ModuleName): Map<string, string[]> {
  const types = readFileSync(join(MUSIC.folder, "types/engine-modules.d.ts"), "utf8");
  const block = types.split(/^declare module /m).find((each) => each.startsWith(`"${name}" {`)) ?? "";
  return new Map([...block.matchAll(/export class (\w+) \{([^}]*)\}/g)].map(([, kind = "", body = ""]) => [kind, [...body.matchAll(/^ {4}(\w+)\(([^)]*)\)/gm)].map(([, method = "", given = ""]) => `${method} ${given === "" ? 0 : given.split(",").length}`)]));
}

test("the modules that the site publishes have the methods that the page is written for", async () => {
  for (const name of ["playdqmj1-music-wasm", "playdqmj1-music-worklet", "playdqmj1-music-mp3"] as const) {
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

function expanded(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(expanded);
  if (typeof value !== "object" || value === null) return value;
  const { $ref } = value as { $ref?: string };
  if ($ref !== undefined) return expanded(SHAPES[$ref]);
  return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, expanded(each)]));
}

test("the published reference is the contract of the engine and of the page", async () => {
  const session = new Session(await realEngine(), () => undefined);
  assert.deepEqual(session.request({ method: "describe" }), expanded(ENGINE_COMMANDS));
  assert.deepEqual(session.request({ method: "contract" }), { version: VERSION, events: EVENTS, errors: ERRORS, reasons: REASONS, exports: expanded(EXPORTS) });
  const { api } = await bench();
  assert.deepEqual((await api.describe()).slice(-PAGE_COMMANDS.length), PAGE_COMMANDS);
});

async function busy(): Promise<[code: number, reason: string | null]> {
  const { api } = await pageBench();
  const [first] = await Promise.allSettled([1, 2].map(() => api.loadRom(new Blob([syntheticRom(64) as Uint8Array<ArrayBuffer>]))));
  const error: unknown = first?.status === "rejected" ? first.reason : null;
  return error instanceof RequestError ? [error.code, error.reason] : assert.fail("the first ROM is not refused");
}

test("a command is refused with the code and for the reasons that the published documents give, and no other", async () => {
  const { methods } = JSON.parse(openrpc()) as { methods: { name: string; errors?: { code: number; data: { reason: string[] } }[] }[] };
  const told = new Map(methods.map(({ name, errors = [] }) => [name, errors.flatMap(({ code, data }) => data.reason.map((reason) => `${code} ${reason}`)).sort()]));
  const found = new Map<string, string[]>([["rom.load", [(await busy()).join(" ")]]]);
  for (const refusal of [...PAGE_REFUSALS, ...ENGINE_REFUSALS]) {
    const { method, code, reason, params } = refusal;
    const { api } = await refusingBench(refusal);
    const error: unknown = await api.request({ method, params }).then(() => null, (cause: unknown) => cause);
    assert.ok(error instanceof RequestError, `${method}: ${reason}`);
    assert.deepEqual([error.code, error.reason], [code, reason], method);
    assert.ok(told.get(method)?.includes(`${code} ${reason}`), `${method}: ${code} ${reason}`);
    found.set(method, [...(found.get(method) ?? []), `${code} ${reason}`]);
  }
  for (const { name, reasons } of PAGE_COMMANDS) {
    assert.deepEqual((found.get(name) ?? []).sort(), told.get(name), name);
    assert.deepEqual([...new Set(told.get(name)?.map((each) => each.split(" ")[1]))].sort(), [...reasons].sort(), name);
  }
  for (const { name, reasons } of ENGINE_COMMANDS) assert.deepEqual(told.get(name), reasons.map((reason) => `-32000 ${reason}`).sort(), name);
});

const TAKEN: Readonly<Record<string, Record<string, unknown>>> = {
  "rom.load": { file: new Blob([syntheticRom(64) as Uint8Array<ArrayBuffer>]) }, "project.open": { id: "ready" }, "project.save": { id: "ready" }, "project.delete": { id: "ready" },
};

test("a command of the page causes the events that the reference gives, and no other", async () => {
  for (const { name, events, example } of PAGE_COMMANDS) {
    const { api, model } = await pageBench();
    const track = model.track?.id ?? -1;
    const [note] = await api.request<{ id: number }[]>({ method: "note.add", params: { track, notes: [{ at: 0, key: 60, velocity: 90, length: 24 }] } });
    await api.request({ method: "view.set", params: { selection: [note?.id ?? -1] } });
    await api.request({ method: "clipboard.copy" });
    await api.request({ method: "export.start", params: { format: "wav" } });
    const heard = new Set<string>();
    for (const { name: event } of EVENTS) api.on(event, () => heard.add(event));
    await api.request({ method: name, params: TAKEN[name] ?? { ...example } });
    assert.deepEqual([...heard].sort(), [...events], name);
  }
});

test("the licenses of what the modules link are listed, and each one is there", () => {
  const folder = join(MUSIC.folder, "public/licenses");
  assert.ok(existsSync(join(folder, "index.html")), "the licenses are absent: build the engine modules first, with scripts/build-wasm.sh");
  const page = readFileSync(join(folder, "index.html"), "utf8");
  const linked = [...new Set([...page.matchAll(/href="(?!https:)([^"]+)"/g)].map(([, path = ""]) => path))];
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && entry.parentPath !== folder);
  assert.deepEqual(linked.sort(), files.map(({ name, parentPath }) => `${basename(parentPath)}/${name}`).sort());
  assert.ok(linked.some((path) => path.startsWith("wasm-bindgen-")));
  const [, lame = ""] = page.split('<h2 id="lame">');
  const [lameFolder = ""] = /mp3lame-sys-[\d.]+/.exec(lame) ?? [];
  const source = gunzipSync(readFileSync(join(folder, lameFolder, `${lameFolder}.tar.gz`)));
  assert.ok(lame.includes(`${lameFolder}/${lameFolder}.tar.gz`) && source.includes("libmp3lame/psymodel.c"));
  assert.match(readFileSync(join(folder, lameFolder, "lame-COPYING"), "utf8"), /GNU LIBRARY GENERAL PUBLIC LICENSE/);
  assert.ok(!binary("playdqmj1-music-wasm").includes("LAME") && binary("playdqmj1-music-mp3").includes("LAME"));
  assert.match(page, /<meta name="robots" content="noindex">/);
  for (const language of LANGUAGES) for (const link of ["/licenses/", "/licenses/#lame"]) assert.ok(MUSIC.content(language).includes(`<a href="${link}">`));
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
      await answered(made, name, () => {
        const work = action.run(made.context, target);
        made.finishExport();
        return work;
      });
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

test("a sound file is put together from its pieces, and named by the engine as a project is", async () => {
  const { api, model, downloads, finishExport } = await realBench(false);
  await api.request({ method: "song.rename", params: { title: "音/A: b" } });
  await api.request({ method: "file.save", params: { kind: "project" } });
  for (const [params, name, type, magic] of [[{ format: "wav" }, "音 A b.wav", "audio/wav", "RIFF"], [{ format: "aiff", per_track: true }, "音 A b.zip", "application/zip", "PK"]] as const) {
    await api.request({ method: "export.start", params });
    await api.request({ method: "song.rename", params: { title: "Later" } });
    finishExport();
    const saved = await api.request<{ name: string; bytes: number }>({ method: "file.save", params: { kind: "export" } });
    const blob = (await api.takeExport()) ?? assert.fail("no file");
    assert.deepEqual([saved.name, saved.bytes, blob.type], [name, model.exported.bytes, type]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    assert.equal(new TextDecoder().decode(bytes.subarray(0, magic.length)), magic);
    if (type === "audio/wav") assert.equal(new DataView(bytes.buffer).getUint32(40, true), bytes.length - 44);
    await api.request({ method: "song.undo" });
  }
  assert.deepEqual(downloads.map(({ name }) => name), ["音 A b.dqmj1-song.json", "音 A b.wav", "音 A b.zip"]);
});

test("an MP3 file is made of the parts that its encoder answers, and an encoder that fails is told", async () => {
  const { api, model, finishEncoding } = await bench(undefined, await realEngine(), await realEncoder());
  await api.request({ method: "song.loop", params: { start: 0, steps: 192 } });
  for (const [params, name] of [[{ format: "mp3", artist: "Zoé" }, "mp3"], [{ format: "mp3", per_track: true, bitrate_mode: "variable" }, "zip"]] as const) {
    await api.request({ method: "export.start", params });
    await finishEncoding();
    assert.deepEqual([model.exported.state, model.exported.name?.split(".").at(-1)], ["done", name]);
    const bytes = Buffer.from(await ((await api.takeExport()) ?? assert.fail("no file")).arrayBuffer());
    assert.equal(bytes.length, model.exported.bytes);
    assert.equal(bytes.subarray(0, 3).toString("latin1") === "ID3", name === "mp3");
    assert.ok(bytes.includes(Buffer.from("LAME4.")) && bytes.includes(Buffer.from("Zoé", "utf16le")) === (name === "mp3"));
  }
  const failing = await bench(undefined, await realEngine());
  await failing.api.request({ method: "export.start", params: { format: "mp3" } });
  await failing.finishEncoding();
  assert.deepEqual([failing.model.exported.state, failing.model.exported.reason, await failing.api.takeExport()], ["failed", "no_encoder", null]);
});

test("each piece of a file leaves the memory of the module once it is taken", async () => {
  const engine = await realEngine();
  const pieces: { at(): unknown }[] = [];
  const take = engine.take_export_piece.bind(engine);
  engine.take_export_piece = () => {
    const piece = take();
    if (piece) pieces.push(piece);
    return piece;
  };
  const { api, finishExport } = await bench(undefined, engine);
  await api.request({ method: "export.start", params: { format: "wav" } });
  finishExport();
  assert.ok(pieces.length > 10);
  for (const piece of pieces) assert.throws(() => piece.at(), /null pointer/);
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

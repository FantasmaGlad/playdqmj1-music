import assert from "node:assert/strict";
import { test } from "node:test";
import { RequestError } from "../src/engine/contract.ts";
import type { MethodHelp } from "../src/engine/contract.ts";
import { pageMethods } from "../src/page-methods.ts";
import { pianoKey } from "../src/shortcuts.ts";
import { ENGINE_COMMANDS, EXPORTS, followed } from "../docs/commands.ts";
import { TEXTS } from "../locales/index.ts";
import { fill } from "../locales/text.ts";
import type { View } from "../src/view/view.ts";
import { MAX_STEP } from "../src/view/view.ts";
import { keyName, positionText, timeText } from "../src/view/time.ts";
import { stopCause } from "../src/workshop.ts";
import { bench, gameBench, ROM } from "./bench.ts";

const refused = (reason: string | null) => (error: unknown): boolean => error instanceof RequestError && error.reason === reason;

test("a program finds the commands of the engine and of the page together", async () => {
  const { api } = await bench();
  const names = (await api.describe()).map(({ name }: MethodHelp) => name);
  assert.equal(new Set(names).size, names.length);
  for (const name of ["song.open_game", "note.add", "view.set", "clipboard.paste", "rom.load", "file.save", "export.take"]) assert.ok(names.includes(name), name);
});

test("a refused request says why", async () => {
  const { api } = await bench();
  await assert.rejects(api.request({ method: "song.open_game", params: { id: 1 } }), refused("no_rom"));
  await assert.rejects(api.request({ method: "nothing" }), refused(null));
  await assert.rejects(api.request(undefined as never), refused(null));
  await assert.rejects(api.request({ method: "song.get", params: [] as never }), refused(null));
  await assert.rejects(api.loadRom(new ArrayBuffer(8)), refused("invalid_file"));
  await assert.rejects(api.loadRom("rom" as never), refused("out_of_range"));
});

test("the view refuses an unknown field and a value out of range", async () => {
  const { api, model } = await bench();
  const before = model.view;
  for (const params of [{ zoom: 1 }, { toString: 1 }, { tool: "pen" }, { left: -1 }, { left: MAX_STEP + 1 }, { velocity: 128 }, { export_format: "midi" }, { export_options: null }, { export_options: { loops: 101 } }, { export_options: { gain: 3 } }, { export_options: { bitrate: 190 } }, { export_options: [] }, { left: Number.NaN }, { octave: 1.5 }, { selection: ["1"] }, { songs_search: "x".repeat(65) }]) {
    await assert.rejects(api.request({ method: "view.set", params }), RequestError);
  }
  assert.equal(model.view, before);
});

test("a command of the page refuses a parameter that its contract does not name", async () => {
  const { api } = await bench();
  for (const method of Object.keys(pageMethods({} as never))) {
    await assert.rejects(api.request({ method, params: { nonsense: 1 } }), refused("unsupported"), method);
    await assert.rejects(api.request({ method, params: { toString: 1 } }), refused("unsupported"), method);
  }
});

test("a program holds copies: what it changes in them changes nothing in the page", async () => {
  const { api, model } = await gameBench();
  const notes = model.notesOf(model.track?.id ?? -1);
  const selection = notes.slice(0, 2).map(({ id }) => id);
  const kept = [...selection];
  const answers = [await api.request<View>({ method: "view.set", params: { selection } }), await api.request<View>({ method: "view.get" })];
  selection.push(-1);
  for (const view of answers) {
    Object.assign(view, { tool: "bogus", left: -5 });
    (view.selection as number[]).push(-1);
  }
  assert.deepEqual([model.view.tool, model.view.left, model.view.selection], ["draw", 0, kept]);
  const [copied] = await api.request<{ key: number }[]>({ method: "clipboard.copy" });
  const key = notes[0]?.key;
  Object.assign(copied ?? {}, { key: -1 });
  assert.deepEqual([model.clipboard[0]?.key, model.notesOf(model.track?.id ?? -1)[0]?.key], [key, key]);
});

test("the examples of the page are parameters that it takes", async () => {
  const { api, context } = await gameBench();
  const own = Object.entries(pageMethods({} as never));
  assert.ok(own.length > 10);
  for (const [method, { example }] of own) {
    if (method === "file.choose") continue;
    const answer = await context.api.request({ method, params: example }).catch((error: unknown) => error);
    if (answer instanceof RequestError) assert.ok(["invalid_file", "unknown_song"].includes(answer.reason ?? ""), `${method}: ${answer.message}`);
  }
  assert.ok((await api.describe()).length > own.length);
});

test("copied notes are added at the asked step, with their distances", async () => {
  const { api, model } = await gameBench();
  const track = model.track?.id ?? -1;
  const chosen = model.notesOf(track).slice(1, 4);
  await api.request({ method: "view.set", params: { selection: chosen.map(({ id }) => id) } });
  await api.request({ method: "clipboard.copy" });
  await api.request({ method: "clipboard.paste", params: { at: 1_000 } });
  const start = chosen[0]?.at ?? 0;
  assert.deepEqual(model.selectedNotes().map(({ at, key }) => [at, key]), chosen.map(({ at, key }) => [at - start + 1_000, key]));
  for (const at of [-1, MAX_STEP + 1, 0.5, "0"]) await assert.rejects(api.request({ method: "clipboard.paste", params: { at } }), refused("out_of_range"));
});

test("the ROM opens, is kept, and leaves the browser when asked", async () => {
  const { api, model, kept } = await bench();
  await api.loadRom(new Blob([ROM]));
  assert.equal(model.rom.loaded, true);
  assert.equal(model.songs.length, 4);
  await Promise.resolve();
  assert.equal(kept.length, 1);
  await api.request({ method: "rom.forget" });
  assert.equal(kept.length, 0);
});

test("a project saved as a file opens again", async () => {
  const { api, model, downloads } = await gameBench();
  await api.request({ method: "song.rename", params: { title: "A/B: C" } });
  assert.equal(model.unsaved, true);
  await api.request({ method: "file.save", params: { kind: "project" } });
  assert.equal(model.unsaved, false);
  assert.equal(downloads[0]?.name, "A B C.dqmj1-song.json");
  const file = (await downloads[0]?.blob.text()) ?? "";
  await api.request({ method: "song.new", params: { title: "", bank: { source: "console" } } });
  await api.request({ method: "song.open", params: { file } });
  assert.equal(model.song?.title, "A/B: C");
  assert.equal(model.song?.tracks.length, 3);
});

test("the bytes of an export are given once done, as often as asked", async () => {
  const { api, model, finishExport } = await gameBench();
  await api.request({ method: "export.start", params: { format: "wav" } });
  assert.equal(await api.takeExport(), null);
  finishExport();
  assert.equal(model.exported.state, "done");
  for (const _ of [1, 2]) assert.equal((await api.takeExport())?.size, model.exported.bytes);
  await api.request({ method: "export.start", params: { format: "wav" } });
  assert.equal(await api.takeExport(), null);
});

test("only the notes that the changes make the console drop are an alert", async () => {
  const { api, model } = await gameBench();
  const track = model.track?.id ?? -1;
  await api.request({ method: "note.add", params: { track, notes: [{ at: 0, key: 110, velocity: 90, length: 12 }] } });
  model.opened("game");
  assert.deepEqual([model.opening.lost, model.losesMore], [1, false]);
  await api.request({ method: "note.add", params: { track, notes: [{ at: 24, key: 111, velocity: 90, length: 12 }] } });
  model.refreshBudget();
  assert.equal(model.losesMore, true);
  await api.request({ method: "song.undo" });
  model.refreshBudget();
  assert.equal(model.losesMore, false);
});

test("a song that stops says why in the language of the page, or with the words of the engine", () => {
  for (const text of [TEXTS.en, TEXTS.fr, TEXTS.ja]) {
    assert.equal(stopCause(text, { state: "stopped", reason: "no_rom", message: "no ROM is loaded" }), text.errors.no_rom);
    assert.equal(stopCause(text, { state: "stopped", reason: "later", message: "a later fault" }), "a later fault");
    assert.equal(stopCause(text, { state: "stopped", reason: null, message: "a later fault" }), "a later fault");
    assert.equal(stopCause(text, { reason: "the song is empty" }), "the song is empty");
    for (const params of [{ state: "stopped" }, undefined, null]) assert.equal(stopCause(text, params), null);
  }
});

test("a listener hears the changes until it is removed", async () => {
  const { api } = await bench();
  let heard = 0;
  const remove = api.on("song.changed", () => { heard += 1; });
  await api.request({ method: "song.rename", params: { title: "1" } });
  remove();
  await api.request({ method: "song.rename", params: { title: "2" } });
  assert.equal(heard, 1);
});

test("a listener that fails stops neither the command nor the others", async (context) => {
  const { api, model } = await bench();
  const logged = context.mock.method(console, "error", () => undefined);
  let heard = 0;
  api.on("song.changed", () => { throw new Error("a fault of the program"); });
  api.on("song.changed", () => { heard += 1; });
  await api.request({ method: "song.rename", params: { title: "Mine" } });
  assert.deepEqual([model.song?.title, heard, logged.mock.callCount()], ["Mine", 1, 1]);
  assert.throws(() => api.on("song.changed", null as never), refused(null));
});

test("texts for a person", () => {
  assert.equal(keyName(60, TEXTS.en.notes), "C4");
  assert.equal(positionText(48 * 5 + 7, 4), "2.2.07");
  assert.equal(timeText(83.45), "1:23.4");
  assert.equal(pianoKey("KeyA", 4), 60);
  assert.equal(pianoKey("Quote", 9), null);
});

function shape(value: unknown): unknown {
  if (typeof value === "string") return [...new Set([...value.matchAll(/\{(\w+)/g)].map(([, name]) => name))].sort();
  if (Array.isArray(value)) return value.map(shape);
  return Object.fromEntries(Object.entries(value as object).map(([key, each]) => [key, shape(each)]).sort(([a], [b]) => String(a).localeCompare(String(b))));
}

test("one thing is not said as several", () => {
  const { details } = TEXTS.en.song;
  assert.equal(fill(details, { tracks: 1, notes: 1 }), "1 track, 1 note");
  assert.equal(fill(details, { tracks: 2, notes: "1,000" }), "2 tracks, 1,000 notes");
  assert.equal(fill(TEXTS.fr.song.details, { tracks: 1, notes: 3 }), "1 piste, 3 notes");
  assert.equal(fill(TEXTS.fr.budget.lost_game, { lost: "1" }), "La console laisse 1 note muette, comme dans le jeu.");
  assert.equal(fill(TEXTS.ja.song.details, { tracks: 1, notes: 1 }), "1 トラック、音符 1 個");
});

const VERBS = [
  { en: /\bopen\b/i, fr: /\bouvrir/i, ja: /開く/ },
  { en: /\bsav(?:e|ing)\b/i, fr: /\benregistrer/i, ja: /保存/ },
  { en: /\bcancel\b/i, fr: /^annuler l/i, ja: /中止/ },
] as const;

test("the buttons that open or save are the same ones in the three languages", () => {
  for (const verb of VERBS) {
    const named = (["en", "fr", "ja"] as const).map((code) => Object.entries(TEXTS[code].actions).filter(([, label]) => verb[code].test(label)).map(([name]) => name).sort());
    assert.ok((named[0]?.length ?? 0) > 0);
    assert.deepEqual(named[1], named[0], String(verb.fr));
    assert.deepEqual(named[2], named[0], String(verb.ja));
  }
});

test("the three languages say the same things with the same values", () => {
  for (const text of [TEXTS.fr, TEXTS.ja]) assert.deepEqual(shape({ ...text, keys: {} }), shape({ ...TEXTS.en, keys: {} }));
  assert.doesNotMatch(JSON.stringify(TEXTS), /""|—|–/);
});

test("each loss of a file and each value of its package has its words", () => {
  const losses = ENGINE_COMMANDS.find(({ name }) => name === "export.estimate")?.result.properties?.["losses"]?.items?.properties?.["cause"]?.enum;
  const options = EXPORTS.map((each) => followed(each.options).properties ?? {});
  const packages = options.flatMap((each) => followed(each["package"] ?? {}).enum ?? []);
  assert.ok(losses && losses.length > 0 && packages.length > 0);
  for (const { export: { losses: told, options: { package: named } } } of Object.values(TEXTS)) {
    assert.deepEqual(Object.keys(told), losses);
    assert.deepEqual(Object.keys(named?.values ?? {}), packages);
  }
  assert.equal(fill(TEXTS.fr.export.losses.voice, { count: 1 }), "1 note resterait muette : toutes les voix sont prises.");
});

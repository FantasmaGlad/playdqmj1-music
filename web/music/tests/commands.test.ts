import assert from "node:assert/strict";
import { test } from "node:test";
import music from "../../../crates/control/schema/music-v1.json" with { type: "json" };
import { LANGUAGES } from "../../shared/languages.ts";
import { HELP_KEYS } from "../locales/text.ts";
import { MUSIC } from "../site.ts";
import type { ActionName } from "../src/actions.ts";
import { ACTIONS, walkNotes } from "../src/actions.ts";
import { SETTING_NAMES, SHOWN_RANGES } from "../src/engine/settings.ts";
import type { FieldName } from "../src/fields.ts";
import { FIELDS } from "../src/fields.ts";
import type { Press } from "../src/shortcuts.ts";
import { SHORTCUTS } from "../src/shortcuts.ts";
import type { Bench } from "./bench.ts";
import { gameBench } from "./bench.ts";
import { faultOfParams } from "./engine/contract.ts";

type Needs = "selection" | "copied" | "edited" | "kept" | "deleting";
type Commands = readonly [names: string, needs?: Needs];

const BUTTONS: Readonly<Record<ActionName, Commands>> = {
  play: ["transport.play"],
  play_here: ["transport.play"],
  to_start: ["transport.seek"],
  stop: ["transport.stop"],
  loop: ["song.loop"],
  undo: ["song.undo"],
  redo: ["song.redo"],
  new_song: ["view.set"],
  create_song: ["view.set song.new track.add"],
  choose_rom: ["file.choose"],
  forget_rom: ["rom.forget"],
  choose_project: ["file.choose"],
  save_project: ["file.save"],
  show_songs: ["view.set"],
  show_settings: ["view.set"],
  open_song: ["song.open_game"],
  add_track: ["track.add view.set"],
  remove_track: ["track.remove"],
  rename_track: ["view.set"],
  mute: ["track.update"],
  solo: ["track.update"],
  select_track: ["view.set"],
  tool_select: ["view.set"],
  tool_draw: ["view.set"],
  tool_erase: ["view.set"],
  copy: ["clipboard.copy", "selection"],
  cut: ["clipboard.copy note.remove view.set", "selection"],
  paste: ["clipboard.paste", "copied"],
  delete: ["note.remove view.set", "selection"],
  select_all: ["view.set"],
  zoom_in: ["view.set"],
  zoom_out: ["view.set"],
  taller: ["view.set"],
  shorter: ["view.set"],
  fit: ["view.set"],
  loop_here: ["track.update"],
  loop_off: ["track.update"],
  end_here: ["track.update"],
  set_setting: ["setting.set"],
  remove_setting: ["setting.remove"],
  quality: ["transport.set"],
  louder: ["transport.set"],
  quieter: ["transport.set"],
  write: ["view.set"],
  octave_up: ["view.set"],
  octave_down: ["view.set"],
  follow: ["view.set"],
  beats: ["view.set"],
  show_export: ["view.set"],
  export_start: ["export.start"],
  export_cancel: ["export.cancel"],
  export_save: ["file.save"],
  show_help: ["view.set"],
  close: ["view.set"],
  replace: ["view.set song.open_game", "edited"],
  keep: ["view.set"],
  menu_project: ["view.set"],
  menu_sound: ["view.set"],
  menu_keyboard: ["view.set"],
  menu_more: ["view.set"],
  menu_track: ["view.set"],
  close_notice: ["view.set"],
  open_kept: ["project.open", "kept"],
  save_kept: ["project.save", "kept"],
  delete_kept: ["view.set", "kept"],
  confirm_delete: ["view.set project.delete", "deleting"],
  close_kept: ["view.set"],
};

const INPUTS: Readonly<Record<FieldName, readonly [value: string | boolean, names: string]>> = {
  title: ["Air", "song.rename"],
  tempo: ["140", "setting.set"],
  volume: ["50", "transport.set"],
  songs_kind: ["all", "view.set"],
  songs_search: ["tune", "view.set"],
  track_name: ["Bass", "track.update view.set"],
  instrument: ["2", "track.update"],
  grid: ["24", "view.set"],
  velocity: ["90", "view.set"],
  setting: ["pan", "view.set"],
  setting_value: ["12", "view.set"],
  left: ["96", "view.set"],
  top: ["100", "view.set"],
  new_bank: ["1", "view.set"],
  export_rate: ["48000", "view.set"],
  export_loops: ["3", "view.set"],
  export_fade: ["2.5", "view.set"],
};

const TARGETS: Partial<Record<ActionName, number>> = { open_song: 2, quality: 1, beats: 3 };

const attributes = (html: string, tag: string, name: string): string[] =>
  [...html.matchAll(new RegExp(`<(?:${tag})\\b[^>]*>`, "g"))].map(([element]) => new RegExp(`${name}="([^"]*)"`).exec(element)?.[1] ?? "");
const names = (made: Bench): string => made.calls.map(({ method }) => method).join(" ");
const firstTrack = ({ model }: Bench): number => model.song?.tracks[0]?.id ?? -1;

async function prepared(needs?: Needs): Promise<Bench> {
  const made = await gameBench();
  const { api, model } = made;
  const [note] = model.notesOf(firstTrack(made));
  assert.ok(note);
  if (needs === "selection" || needs === "copied") await api.request({ method: "view.set", params: { selection: [note.id] } });
  if (needs === "copied") await api.request({ method: "clipboard.copy" });
  if (needs === "edited") model.replacement = [{ method: "song.open_game", params: { id: 2 } }];
  if (needs === "kept" || needs === "deleting") {
    await api.request({ method: "song.rename", params: { title: "Kept" } });
    await api.request({ method: "song.new", params: { title: "Next", bank: { source: "console" } } });
    await api.request({ method: "project.list" });
  }
  if (needs === "deleting") [model.deleting = null] = model.keeping.songs;
  return made;
}

test("every button of the page has its command, and every command its button", async () => {
  for (const language of LANGUAGES) {
    const found = attributes(MUSIC.content(language), "button", "data-action").filter((name) => name !== "");
    assert.deepEqual([...new Set(found)].sort(), Object.keys(ACTIONS).sort(), language.code);
  }
  for (const [name, [expected, needs]] of Object.entries(BUTTONS) as [ActionName, Commands][]) {
    const made = await prepared(needs);
    await ACTIONS[name].run(made.context, TARGETS[name] ?? firstTrack(made));
    assert.equal(names(made), expected, name);
  }
});

test("every field of the page has its command, and every command its field", async () => {
  for (const language of LANGUAGES) {
    const found = attributes(MUSIC.content(language), "input|select", "data-field").filter((name) => name !== "");
    assert.deepEqual([...new Set(found)].sort(), Object.keys(FIELDS).sort(), language.code);
  }
  for (const [name, [value, expected]] of Object.entries(INPUTS) as [FieldName, readonly [string | boolean, string]][]) {
    const made = await gameBench();
    const target = firstTrack(made);
    await FIELDS[name].write(made.context, value, target);
    assert.equal(names(made), expected, name);
    assert.equal(String(FIELDS[name].read(made.model, target, made.context.text)), String(value), name);
  }
});

const press = (key: string, code = "", held: Partial<Press> = {}): Press => ({ key, code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...held });
const ctrl = { ctrlKey: true };
const shift = { shiftKey: true };

const PRESSES: readonly (readonly [Press, string])[] = [
  [press(" ", "Space"), "transport.play"],
  [press(" ", "Space", shift), "transport.play"],
  [press("z", "KeyW", ctrl), "song.undo"],
  [press("Z", "KeyZ", { ...ctrl, ...shift }), "song.redo"],
  [press("y", "KeyY", { metaKey: true }), "song.redo"],
  [press("s", "KeyS", ctrl), "file.save"],
  [press("c", "KeyC", ctrl), "clipboard.copy"],
  [press("x", "KeyX", ctrl), "clipboard.copy note.remove view.set"],
  [press("v", "KeyV", ctrl), "clipboard.paste"],
  [press("a", "KeyQ", ctrl), "view.set"],
  [press("Escape"), "view.set"],
  [press("&", "Digit1"), "view.set"],
  [press("2", "Digit2"), "view.set"],
  [press("3", "Digit3"), "view.set"],
  [press("o", "KeyO", ctrl), "file.choose"],
  [press("e", "KeyE", ctrl), "view.set"],
  [press("ArrowUp", "", shift), "note.update view.set"],
  [press("ArrowRight", "", shift), "note.update"],
  [press("ArrowDown"), "note.update view.set"],
  [press("Enter"), "note.add view.set"],
  [press("Delete"), "note.remove view.set"],
  [press("PageDown"), "view.set"],
  [press("End"), "view.set"],
  [press("+"), "view.set"],
  [press("-"), "view.set"],
  [press("x", "KeyX"), "view.set"],
  [press("c", "KeyC"), "view.set"],
  [press("b", "KeyB"), "note.update"],
  [press("?", "", shift), "view.set"],
];

test("the tempo changes where the song reads it, in the last of the tracks that write it there", async () => {
  const made = await gameBench();
  const tracks = made.model.song?.tracks.map(({ id }) => id) ?? [];
  await made.api.request({ method: "setting.set", params: { track: tracks[2], at: 0, name: "tempo", value: 90 } });
  await made.api.request({ method: "setting.set", params: { track: tracks[1], at: 96, name: "tempo", value: 60 } });
  for (const [at, value, track, step] of [[0, 90, tracks[2], 0], [96, 60, tracks[1], 96], [200, 60, tracks[1], 96]] as const) {
    await made.api.request({ method: "transport.seek", params: { at } });
    assert.equal(FIELDS.tempo.read(made.model, -1, made.context.text), value);
    await FIELDS.tempo.write(made.context, String(value), -1);
    assert.deepEqual(made.calls.at(-1)?.params, { track, at: step, name: "tempo", value });
  }
});

test("every shortcut is in the help and has its command", async () => {
  assert.deepEqual(SHORTCUTS.map(({ help }) => help).sort(), [...HELP_KEYS].sort());
  const used = new Set<string>();
  for (const [event, expected] of PRESSES) {
    const made = await prepared("copied");
    const shortcut = SHORTCUTS.find((each) => each.test(event));
    assert.ok(shortcut, event.key);
    used.add(shortcut.help);
    await shortcut.run(made.context, event);
    assert.equal(names(made), expected, shortcut.help);
  }
  assert.equal(used.size, SHORTCUTS.length);
});

test("every drawing and every key of a menu is named for a screen reader", () => {
  for (const language of LANGUAGES) {
    const page = MUSIC.content(language);
    const canvases = [...page.matchAll(/<canvas[^>]*>/g)].map(([canvas]) => canvas);
    assert.equal(canvases.length, 6);
    for (const canvas of canvases) assert.match(canvas, /role="(?:img|application)" aria-label="[^"]+"/);
    const items = [...page.matchAll(/<button[^>]*role="menuitem[^>]*>.*?<\/button>/g)].map(([item]) => item);
    assert.ok(items.filter((item) => item.includes("<kbd")).length > 9);
    for (const item of items) assert.equal(/aria-keyshortcuts="[^"]+"/.test(item), item.includes("<kbd"), item);
  }
});

test("the arrows keep the moved notes in view, and leave the view alone while one of them is there", async () => {
  const made = await gameBench();
  const { api, context, model } = made;
  const track = firstTrack(made);
  const notes = [{ at: 0, key: 60, velocity: 90, length: 12 }, { at: 1_200, key: 60, velocity: 90, length: 12 }];
  const added = await api.request<{ id: number }[]>({ method: "note.add", params: { track, notes } });
  const walk = async (ids: readonly number[], key: string, times: number): Promise<void> => {
    await api.request({ method: "view.set", params: { selection: ids } });
    const arrow = SHORTCUTS.find(({ test: isIts }) => isIts(press(key)));
    for (let turn = 0; turn < times; turn += 1) await arrow?.run(context, press(key));
  };
  const [near = -1, far = -1] = added.map(({ id }) => id);
  const { width, height } = context.gridSize();
  const inView = (id: number): boolean => {
    const { left, top, step_width, key_height } = model.view;
    const note = model.notesOf(track).find((each) => each.id === id) ?? assert.fail();
    return note.at >= left && note.at < left + width / step_width && note.key < top && note.key >= top - height / key_height;
  };
  await api.request({ method: "view.set", params: { top: 70 } });
  await walk([near], "ArrowUp", 20);
  assert.ok(inView(near) && model.view.top > 70, String(model.view.top));
  await walk([near, far], "ArrowRight", 4);
  assert.deepEqual([inView(near), model.view.left], [true, 0]);
  await walk([near, far], "ArrowRight", 60);
  assert.ok(inView(far) && model.view.left > 0);
});

test("a song is not played from its end, unless it loops", async () => {
  const made = await gameBench();
  await made.api.request({ method: "view.set", params: { cursor_at: made.model.song?.steps ?? 0 } });
  for (const [isLooped, expected] of [[true, "transport.play"], [false, ""]] as const) {
    made.calls.length = 0;
    await made.api.request({ method: "song.loop", params: { start: isLooped ? 0 : null } });
    assert.equal(ACTIONS.play_here.enabled(made.model), isLooped);
    await ACTIONS.play_here.run(made.context);
    assert.equal(names(made), expected);
  }
});

test("the play button pauses a song that plays", async () => {
  const made = await gameBench();
  for (const expected of ["playing", "paused", "playing"]) {
    await ACTIONS.play.run(made.context);
    assert.equal(made.model.transport?.state, expected);
    assert.equal(ACTIONS.play.label(made.model), expected === "playing" ? "pause" : "play");
  }
});

test("the loop button sets and removes the loop of the song in one step", async () => {
  const made = await gameBench();
  const starts = () => made.model.song?.tracks.map(({ loop_start }) => loop_start);
  assert.equal(ACTIONS.loop.pressed(made.model), true);
  await ACTIONS.loop.run(made.context);
  assert.deepEqual(starts(), [null, null, null]);
  await made.api.request({ method: "song.undo" });
  assert.deepEqual(starts(), [0, 0, 0]);
});

test("a song with changes is not replaced before the answer", async () => {
  const made = await gameBench();
  await made.api.request({ method: "song.rename", params: { title: "Mine" } });
  await ACTIONS.open_song.run(made.context, 2);
  assert.equal(names(made), "view.set");
  assert.equal(made.model.view.dialog, "replace");
  assert.equal(made.model.song?.title, "Mine");
  await ACTIONS.replace.run(made.context);
  assert.equal(made.model.song?.title, "LARGE_TUNE");
  assert.equal(made.model.view.dialog, "none");
  assert.equal(made.model.unsaved, false);
});

test("an answer without a song to open changes nothing", async () => {
  const made = await gameBench();
  await made.api.request({ method: "song.rename", params: { title: "Mine" } });
  await ACTIONS.replace.run(made.context);
  assert.deepEqual([made.model.song?.title, made.model.unsaved], ["Mine", true]);
});

test("the ranges that the lane shows are values that the engine takes", () => {
  type Named = { name: { const: string }; value?: unknown };
  const methods = music.methods as unknown as { name: string; params: { oneOf: { properties: Named }[] } }[];
  const set = methods.find(({ name }) => name === "setting.set")?.params.oneOf ?? [];
  const known = new Set(set.flatMap(({ properties: { name, value } }) => (value ? [name.const] : [])));
  assert.deepEqual([...known].sort(), [...SETTING_NAMES].sort());
  for (const [name, [low, high]] of Object.entries(SHOWN_RANGES)) {
    assert.ok(low < high, name);
    for (const value of [low, high]) assert.equal(faultOfParams("setting.set", { track: 1, at: 0, name, value }), null, `${name} ${value}`);
    assert.notEqual(faultOfParams("setting.set", { track: 1, at: 0, name, value: 1 << 20 }), null, name);
  }
  const [slowest, fastest] = SHOWN_RANGES.tempo;
  assert.ok(slowest <= 20 && fastest >= 300);
});

test("walking through a large selection stays quick", async () => {
  const made = await gameBench(2);
  const track = firstTrack(made);
  const notes = Array.from({ length: 60_000 }, (_, index) => ({ at: index, key: 60, velocity: 90, length: 1 }));
  await made.api.request({ method: "note.add", params: { track, notes } });
  const all = made.model.notesOf(track).map(({ id }) => id);
  let read = 0;
  made.model.view = { ...made.model.view, selection: new Proxy(all.slice(0, -1), { get: (target, name) => { read += 1; return Reflect.get(target, name) as unknown; } }) };
  await walkNotes(made.context, true, false);
  assert.deepEqual(made.model.view.selection, all.slice(-1));
  assert.ok(read < 4 * all.length, String(read));
});

test("the arrows follow the first of the moved notes when it leaves the view", async () => {
  const made = await gameBench();
  const { api, context, model } = made;
  const track = firstTrack(made);
  const notes = [{ at: 0, key: 60, velocity: 90, length: 12 }, { at: 480, key: 60, velocity: 90, length: 12 }];
  const added = await api.request<{ id: number }[]>({ method: "note.add", params: { track, notes } });
  await api.request({ method: "view.set", params: { selection: added.map(({ id }) => id) } });
  const arrow = SHORTCUTS.find(({ test: isIts }) => isIts(press("ArrowRight")));
  for (let turn = 0; turn < 30; turn += 1) await arrow?.run(context, press("ArrowRight"));
  const [, leading] = model.selectedNotes();
  assert.equal(leading?.at, 840);
  assert.ok(model.view.left + context.gridSize().width / model.view.step_width > 840, String(model.view.left));
});

test("playing from a cursor that the song does not reach says why nothing is heard", async () => {
  const made = await gameBench();
  await made.api.request({ method: "song.loop", params: { start: null } });
  await made.api.request({ method: "view.set", params: { cursor_at: 5_000 } });
  const shortcut = SHORTCUTS.find(({ help }) => help === "play_here");
  await shortcut?.run(made.context, press(" ", "Space", shift));
  assert.deepEqual([made.model.transport?.state, made.said], ["stopped", [made.context.text.song.past_end]]);
});

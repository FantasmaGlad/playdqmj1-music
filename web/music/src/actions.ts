import type { Api } from "./api.ts";
import type { Call, ExportStatus, NewNote, Note, Quality, Track } from "./engine/contract.ts";
import { KEYS, MAX_VELOCITY, RequestError } from "./engine/contract.ts";
import { exportFailure } from "./failure.ts";
import type { Text } from "../locales/text.ts";
import { fill } from "../locales/text.ts";
import type { Model } from "./view/model.ts";
import { centeredTop, revealed } from "./view/geometry.ts";
import { snapDown } from "./view/time.ts";
import type { Menu, Tool, View } from "./view/view.ts";
import { clampField } from "./view/view.ts";

export type Context = {
  readonly api: Pick<Api, "request" | "on">;
  readonly model: Model;
  readonly text: Text;
  readonly say: (text: string) => void;
  readonly gridSize: () => { width: number; height: number };
};
export type Action = {
  readonly run: (context: Context, target: number) => Promise<unknown>;
  readonly needsOwnGesture?: boolean;
  readonly enabled?: (model: Model, target: number) => boolean;
  readonly checked?: (model: Model, target: number) => boolean;
  readonly expanded?: (model: Model, target: number) => boolean;
  readonly pressed?: (model: Model, target: number) => boolean;
  readonly label?: (model: Model) => "play" | "pause" | "choose_rom" | "change_rom" | "export" | "export_cancel";
};

export const QUALITIES: readonly Quality[] = ["classic", "high", "ultra"];
const ZOOM = 1.25;
const FIT_MARGIN = 0.96;

const call = (method: string, params?: Record<string, unknown>) => ({ api }: Context) => api.request({ method, ...(params && { params }) });
export const setView = ({ api }: { readonly api: Pick<Api, "request"> }, params: Partial<View>): Promise<unknown> => api.request({ method: "view.set", params });
export function moveCursor(context: Context, change: Partial<View>): Promise<unknown> {
  const { view } = context.model;
  const { cursor_at = view.cursor_at, cursor_key = view.cursor_key } = change;
  return setView(context, { ...revealed(view, context.gridSize(), cursor_at, cursor_key), ...change });
}
const nothing = (): Promise<void> => Promise.resolve();
const trackOf = (model: Model, id: number): Track | undefined => model.song?.tracks.find((track) => track.id === id);
const hasTrack = (model: Model): boolean => model.track !== null;
const hasSelection = (model: Model): boolean => model.view.selection.length > 0;

function onTrack(run: (context: Context, track: Track) => Promise<unknown>) {
  return (context: Context): Promise<unknown> => (context.model.track ? run(context, context.model.track) : nothing());
}

async function openSong({ api, model }: Context, calls: readonly Call[]): Promise<void> {
  if (calls.length === 0) return;
  for (const each of calls) await api.request(each);
  model.savedRevision = model.song?.revision ?? null;
}

export async function replaceSong(context: Context, calls: readonly Call[]): Promise<unknown> {
  if (!context.model.unsaved) return openSong(context, calls);
  context.model.replacement = calls;
  return setView(context, { dialog: "replace" });
}

export function newSong({ model, text }: Pick<Context, "model" | "text">): readonly Call[] {
  const id = model.view.new_bank;
  const bank = id === null ? { source: "console" } : { source: "rom", id };
  return [
    { method: "song.new", params: { title: text.song.untitled, bank } },
    { method: "track.add", params: { name: fill(text.song.track, { number: 1 }), program: 0 } },
  ];
}

async function createSong(context: Context): Promise<unknown> {
  await setView(context, { dialog: "none" });
  return replaceSong(context, newSong(context));
}

async function removeNotes({ api, model }: Context): Promise<unknown> {
  const { track, view } = model;
  if (!track || view.selection.length === 0) return nothing();
  await api.request({ method: "note.remove", params: { track: track.id, ids: [...view.selection] } });
  return setView({ api }, { selection: [] });
}

type NoteChange = Pick<Note, "id"> & Partial<NewNote>;

export async function updateNotes({ api, model }: Context, change: (notes: readonly Note[]) => NoteChange[]): Promise<unknown> {
  const { track } = model;
  const notes = model.selectedNotes();
  if (!track || notes.length === 0) return nothing();
  return api.request({ method: "note.update", params: { track: track.id, notes: change(notes) } });
}

export function moved(notes: readonly Note[], steps: number, keys: number): NoteChange[] {
  const first = Math.min(...notes.map(({ at }) => at));
  const low = Math.min(...notes.map(({ key }) => key));
  const high = Math.max(...notes.map(({ key }) => key));
  const right = Math.max(steps, -first);
  const up = Math.min(Math.max(keys, -low), KEYS - 1 - high);
  return notes.map(({ id, at, key }) => ({ id, at: at + right, key: key + up }));
}

export const resized = (notes: readonly Note[], steps: number): NoteChange[] =>
  notes.map(({ id, length }) => ({ id, length: Math.max(1, length + steps) }));

export async function addNotes({ api, model }: Context, notes: readonly NewNote[]): Promise<unknown> {
  const { track } = model;
  if (!track || notes.length === 0) return nothing();
  const added = await api.request<Note[]>({ method: "note.add", params: { track: track.id, notes } });
  return setView({ api }, { selection: added.map(({ id }) => id) });
}

async function moveNotes(context: Context, steps: number, keys: number): Promise<unknown> {
  const { model } = context;
  const placesOf = (notes: readonly Note[]) => notes.map(({ at, key }) => revealed(model.view, context.gridSize(), at, key));
  const isShown = ({ left, top }: Pick<View, "left" | "top">): boolean => left === model.view.left && top === model.view.top;
  const leading = (): readonly Note[] => model.selectedNotes().toSorted((a, b) => (b.at - a.at) * steps + (b.key - a.key) * keys);
  const wasLeadingShown = placesOf(leading().slice(0, 1)).some(isShown);
  await updateNotes(context, (notes) => moved(notes, steps, keys));
  const places = placesOf(leading());
  const [first] = places;
  return !first || (wasLeadingShown ? isShown(first) : places.some(isShown)) ? nothing() : setView(context, first);
}

export async function movePoint(context: Context, steps: number, keys: number): Promise<unknown> {
  const { model } = context;
  const { cursor_at: at, cursor_key: key, grid } = model.view;
  if (model.view.selection.length > 0) return moveNotes(context, steps * grid, keys);
  return moveCursor(context, {
    cursor_at: clampField("cursor_at", snapDown(at, grid) + steps * grid),
    cursor_key: clampField("cursor_key", key + keys),
  });
}

export async function walkNotes(context: Context, forward: boolean, extend: boolean): Promise<unknown> {
  const { model } = context;
  const { track, view } = model;
  if (!track) return nothing();
  const notes = model.notesOf(track.id);
  const selected = new Set(view.selection);
  const chosen = notes.flatMap(({ id }, index) => (selected.has(id) ? [index] : []));
  const fromCursor = notes.findIndex(({ at }) => at >= view.cursor_at);
  const start = fromCursor < 0 ? notes.length : fromCursor;
  const next = forward ? (chosen.length > 0 ? (chosen.at(-1) ?? 0) + 1 : start) : (chosen[0] ?? start) - 1;
  const note = notes[next];
  if (!note) return nothing();
  return moveCursor(context, { selection: extend ? [...view.selection, note.id] : [note.id], cursor_at: note.at, cursor_key: note.key });
}

export function zoomed(view: View, factor: number, x: number): Partial<View> {
  const step_width = clampField("step_width", view.step_width * factor);
  return { step_width, left: clampField("left", view.left + x / view.step_width - x / step_width) };
}

export function stretched(view: View, factor: number, y: number): Partial<View> {
  const key_height = clampField("key_height", view.key_height * factor);
  return { key_height, top: clampField("top", view.top - y / view.key_height + y / key_height) };
}

const zoom = (factor: number) => (context: Context) => setView(context, zoomed(context.model.view, factor, context.gridSize().width / 2));
const stretch = (factor: number) => (context: Context) => setView(context, stretched(context.model.view, factor, context.gridSize().height / 2));

export const showTrack = (context: Context, track: number): Promise<unknown> =>
  setView(context, { track, top: centeredTop(context.model.notesOf(track), context.model.view, context.gridSize().height) });

const fit = onTrack((context, { id, steps }) => {
  const { width, height } = context.gridSize();
  return setView(context, {
    left: 0,
    step_width: clampField("step_width", (width * FIT_MARGIN) / Math.max(1, steps)),
    top: centeredTop(context.model.notesOf(id), context.model.view, height),
  });
});

const setSetting = onTrack(({ api, model: { view } }, { id }) =>
  api.request({ method: "setting.set", params: { track: id, at: view.cursor_at, name: view.setting, value: view.setting_value } }),
);

const removeSetting = onTrack(({ api, model: { view } }, { id, settings }) => {
  const ids = settings.filter(({ name, at }) => name === view.setting && at === view.cursor_at).map((setting) => setting.id);
  return ids.length === 0 ? nothing() : api.request({ method: "setting.remove", params: { track: id, ids } });
});

async function answerReplace(context: Context, calls: readonly Call[]): Promise<void> {
  context.model.replacement = [];
  await setView(context, { dialog: "none" });
  context.model.abandoned = true;
  try {
    await openSong(context, calls);
  } finally {
    context.model.abandoned = false;
  }
}

const exporting = ({ exported }: Model): boolean => exported.state === "running";

async function exportSong({ api, model, say, text }: Context): Promise<void> {
  const { promise: ended, resolve } = Promise.withResolvers<string>();
  const remove = api.on("export.changed", (params) => {
    const { state } = params as ExportStatus;
    if (state !== "running") resolve(state);
  });
  try {
    await api.request({ method: "export.start", params: model.exportParams });
    const state = await ended;
    if (state === "done") await api.request({ method: "file.save", params: { kind: "export" } });
    if (state === "failed" && model.view.dialog !== "export") say(exportFailure(text, model.exported.reason));
  } finally {
    remove();
  }
}

const onKept = (method: string) => ({ api, model }: Context): Promise<unknown> => {
  const [first] = model.keeping.songs;
  return first ? api.request({ method, params: { id: first.id } }) : nothing();
};
async function askDelete(context: Context): Promise<unknown> {
  context.model.deleting = context.model.keeping.songs[0] ?? null;
  return setView(context, { dialog: "delete" });
}
async function deleteKept(context: Context): Promise<unknown> {
  const { deleting } = context.model;
  await setView(context, { dialog: "none" });
  return deleting ? context.api.request({ method: "project.delete", params: { id: deleting.id } }) : nothing();
}
const canOpenKept = ({ keeping, rom }: Model): boolean => {
  const state = keeping.songs[0]?.state;
  return state === "ready" || (state === "no_rom" && rom.loaded);
};
const hasKept = ({ keeping }: Model): boolean => keeping.songs.length > 0;

const tool = (name: Tool): Action => ({ run: call("view.set", { tool: name }), pressed: ({ view }) => view.tool === name });
const VOLUME_STEP = 10;
const FULL_VOLUME = 100;
const changeVolume = (change: number) => ({ api, model }: Context): Promise<unknown> => {
  const volume = Math.min(FULL_VOLUME, Math.max(0, (model.transport?.volume ?? FULL_VOLUME) + change));
  return api.request({ method: "transport.set", params: { volume } });
};
const changeOctave = (change: number) => (context: Context): Promise<unknown> =>
  setView(context, { octave: clampField("octave", context.model.view.octave + change) });

const looping = (model: Model): readonly Track[] => model.song?.tracks.filter(({ steps }) => steps > 0) ?? [];
export const isLooped = (model: Model): boolean => looping(model).some(({ loop_start }) => loop_start !== null);

const canPlayHere = (model: Model): boolean => isLooped(model) || model.view.cursor_at < (model.song?.steps ?? 0);

const toggleLoop = ({ api, model }: Context): Promise<unknown> =>
  api.request({ method: "song.loop", params: { start: isLooped(model) ? null : 0 } });

const menu = (name: Exclude<Menu, "none" | "track">): Action => ({
  run: (context) => setView(context, { menu: context.model.view.menu === name ? "none" : name }),
  expanded: ({ view }) => view.menu === name,
});
const updateTrack = (change: (track: Track, view: View) => Record<string, unknown>) =>
  onTrack(({ api, model }, track) => api.request({ method: "track.update", params: { track: track.id, ...change(track, model.view) } }));
const playing = (model: Model): boolean => model.transport?.state === "playing";

export const ACTIONS = {
  play: {
    run: (context) => call(playing(context.model) ? "transport.pause" : "transport.play")(context),
    pressed: playing,
    label: (model) => (playing(model) ? "pause" : "play"),
  },
  play_here: {
    run: async (context) => {
      if (!canPlayHere(context.model)) return context.say(context.text.song.past_end);
      return call("transport.play", { from: context.model.view.cursor_at })(context);
    },
    enabled: canPlayHere,
  },
  to_start: { run: call("transport.seek", { at: 0 }) },
  stop: { run: call("transport.stop") },
  loop: { run: toggleLoop, enabled: (model) => looping(model).length > 0, pressed: isLooped },
  undo: { run: call("song.undo"), enabled: ({ song }) => song?.can_undo ?? false },
  redo: { run: call("song.redo"), enabled: ({ song }) => song?.can_redo ?? false },
  new_song: { run: call("view.set", { dialog: "new" }) },
  create_song: { run: createSong },
  choose_rom: { run: call("file.choose", { kind: "rom" }), label: ({ rom }) => (rom.loaded ? "change_rom" : "choose_rom") },
  forget_rom: { run: call("rom.forget"), enabled: ({ rom }) => rom.loaded },
  choose_project: { run: call("file.choose", { kind: "project" }) },
  save_project: { run: call("file.save", { kind: "project" }) },
  show_settings: { run: (context) => setView(context, { settings: !context.model.view.settings }), pressed: ({ view }) => view.settings },
  show_songs: { run: (context) => setView(context, { songs: !context.model.view.songs }), expanded: ({ view }) => view.songs },
  open_song: { run: (context, id) => replaceSong(context, [{ method: "song.open_game", params: { id } }]) },
  add_track: {
    run: async ({ api, model, text }) => {
      const number = (model.song?.tracks.length ?? 0) + 1;
      const track = await api.request<Track>({ method: "track.add", params: { name: fill(text.song.track, { number }), program: 0 } });
      return setView({ api }, { track: track.id });
    },
  },
  remove_track: { run: onTrack(({ api }, { id }) => api.request({ method: "track.remove", params: { track: id } })), enabled: hasTrack },
  rename_track: { run: (context, track) => setView(context, { renaming: track < 0 ? (context.model.track?.id ?? null) : track }), enabled: hasTrack },
  mute: {
    run: ({ api, model }, track) => api.request({ method: "track.update", params: { track, muted: !trackOf(model, track)?.muted } }),
    pressed: (model, track) => trackOf(model, track)?.muted ?? false,
  },
  solo: {
    run: ({ api, model }, track) => api.request({ method: "track.update", params: { track, solo: !trackOf(model, track)?.solo } }),
    pressed: (model, track) => trackOf(model, track)?.solo ?? false,
  },
  select_track: { run: showTrack, pressed: (model, track) => model.track?.id === track },
  tool_select: tool("select"),
  tool_draw: tool("draw"),
  tool_erase: tool("erase"),
  copy: { run: call("clipboard.copy"), enabled: hasSelection },
  cut: { run: async (context) => { await context.api.request({ method: "clipboard.copy" }); return removeNotes(context); }, enabled: hasSelection },
  paste: { run: call("clipboard.paste"), enabled: ({ clipboard, track }) => track !== null && clipboard.length > 0 },
  delete: { run: removeNotes, enabled: hasSelection },
  select_all: { run: onTrack((context, { id }) => setView(context, { selection: context.model.notesOf(id).map((note) => note.id) })), enabled: hasTrack },
  zoom_in: { run: zoom(ZOOM) },
  zoom_out: { run: zoom(1 / ZOOM) },
  taller: { run: stretch(ZOOM) },
  shorter: { run: stretch(1 / ZOOM) },
  fit: { run: fit, enabled: hasTrack },
  loop_here: { run: updateTrack((_, { cursor_at }) => ({ loop_start: cursor_at })), enabled: hasTrack },
  loop_off: { run: updateTrack(() => ({ loop_start: null })), enabled: ({ track }) => track !== null && track.loop_start !== null },
  end_here: { run: updateTrack((_, { cursor_at }) => ({ steps: cursor_at })), enabled: hasTrack },
  set_setting: { run: setSetting, enabled: hasTrack },
  remove_setting: { run: removeSetting, enabled: hasTrack },
  quality: {
    run: ({ api }, index) => api.request({ method: "transport.set", params: { quality: QUALITIES[index] } }),
    checked: ({ transport }, index) => transport?.quality === QUALITIES[index],
  },
  louder: { run: changeVolume(VOLUME_STEP), enabled: ({ transport }) => (transport?.volume ?? 0) < FULL_VOLUME },
  quieter: { run: changeVolume(-VOLUME_STEP), enabled: ({ transport }) => (transport?.volume ?? 0) > 0 },
  write: { run: (context) => setView(context, { write: !context.model.view.write }), checked: ({ view }) => view.write },
  octave_up: { run: changeOctave(1) },
  octave_down: { run: changeOctave(-1) },
  follow: { run: (context) => setView(context, { follow: !context.model.view.follow }), checked: ({ view }) => view.follow },
  beats: { run: (context, beats) => setView(context, { beats }), checked: ({ view }, beats) => view.beats === beats },
  show_export: { run: call("view.set", { dialog: "export" }) },
  export: {
    run: (context) => (exporting(context.model) ? call("export.cancel") : exportSong)(context),
    needsOwnGesture: true,
    enabled: (model) => exporting(model) || !(model.estimate instanceof RequestError),
    label: (model) => (exporting(model) ? "export_cancel" : "export"),
  },
  show_help: { run: call("view.set", { dialog: "help" }) },
  close: { run: call("view.set", { dialog: "none" }) },
  replace: { run: (context) => answerReplace(context, context.model.replacement) },
  keep: { run: call("view.set", { dialog: "none" }) },
  menu_project: menu("project"),
  menu_sound: menu("sound"),
  menu_keyboard: menu("keyboard"),
  menu_more: menu("more"),
  menu_track: {
    run: (context, track) => {
      const { view } = context.model;
      return setView(context, { track, menu: view.menu === "track" && context.model.track?.id === track ? "none" : "track" });
    },
    expanded: ({ view, track }, target) => view.menu === "track" && track?.id === target,
  },
  close_notice: { run: call("view.set", { notice: false }) },
  open_kept: { run: onKept("project.open"), enabled: canOpenKept },
  save_kept: { run: onKept("project.save"), enabled: hasKept },
  delete_kept: { run: askDelete, enabled: hasKept },
  confirm_delete: { run: deleteKept },
  close_kept: { run: call("view.set", { kept: false }) },
} as const satisfies Record<string, Action>;

export type ActionName = keyof typeof ACTIONS;

export async function changeVelocity(context: Context, change: number): Promise<unknown> {
  const within = (velocity: number): number => Math.min(MAX_VELOCITY, Math.max(1, velocity + change));
  if (context.model.view.selection.length === 0) return setView(context, { velocity: within(context.model.view.velocity) });
  return updateNotes(context, (notes) => notes.map(({ id, velocity }) => ({ id, velocity: within(velocity) })));
}

import type { Text } from "../locales/text.ts";
import { trackTitle } from "../locales/text.ts";
import type { Context } from "./actions.ts";
import type { Song } from "./engine/contract.ts";
import { setView, updateNotes } from "./actions.ts";
import type { Model } from "./view/model.ts";
import type { View } from "./view/view.ts";
import { VIEW_RULES } from "./view/view.ts";

type Value = string | number | boolean;
export type Field = {
  readonly read: (model: Model, target: number, text: Text) => Value;
  readonly write: (context: Context, value: Value, target: number) => Promise<unknown>;
  readonly live?: boolean;
};

type NumberField = "grid" | "setting_value" | "left" | "top" | "export_rate" | "export_loops" | "export_fade";
type OtherField = "setting" | "songs_kind" | "songs_search";

const field = (name: NumberField | OtherField, live = false): Field => ({
  read: ({ view }) => view[name],
  write: (context, value) => {
    const { type } = VIEW_RULES[name];
    return setView(context, { [name]: type === "number" || type === "integer" ? Number(value) : value } as Partial<View>);
  },
  live,
});

const tempoOf = ({ song, transport }: Model): Song["tempos"][number] | undefined => song?.tempos.findLast(({ at }) => at <= (transport?.at ?? 0));

const tempo: Field = {
  read: (model) => tempoOf(model)?.bpm ?? "",
  write: ({ api, model }, value) => {
    const at = tempoOf(model)?.at ?? 0;
    const tracks = model.song?.tracks ?? [];
    const track = tracks.findLast(({ settings }) => settings.some((setting) => setting.name === "tempo" && setting.at === at)) ?? tracks[0];
    if (!track) return Promise.resolve();
    return api.request({ method: "setting.set", params: { track: track.id, at, name: "tempo", value: Number(value) } });
  },
};

const velocity: Field = {
  read: (model) => model.selectedNotes()[0]?.velocity ?? model.view.velocity,
  write: async (context, value) => {
    await setView(context, { velocity: Number(value) });
    return updateNotes(context, (notes) => notes.map(({ id }) => ({ id, velocity: Number(value) })));
  },
};

const instrument: Field = {
  read: ({ song }, id) => song?.tracks.find((track) => track.id === id)?.program ?? "",
  write: ({ api }, program, track) => api.request({ method: "track.update", params: { track, program: Number(program) } }),
};

export const FIELDS = {
  title: { read: ({ song }) => song?.title ?? "", write: ({ api }, title) => api.request({ method: "song.rename", params: { title } }) },
  tempo,
  volume: {
    read: ({ transport }) => transport?.volume ?? 0,
    write: ({ api }, volume) => api.request({ method: "transport.set", params: { volume: Number(volume) } }),
    live: true,
  },
  songs_kind: field("songs_kind"),
  songs_search: field("songs_search", true),
  track_name: {
    read: ({ song }, id, text) => trackTitle(text, song?.tracks.find((track) => track.id === id)?.name ?? ""),
    write: async ({ api }, name, track) => {
      await api.request({ method: "track.update", params: { track, name } });
      return setView({ api }, { renaming: null });
    },
  },
  instrument,
  grid: field("grid"),
  velocity,
  setting: field("setting"),
  setting_value: field("setting_value"),
  left: field("left", true),
  top: field("top", true),
  new_bank: {
    read: ({ view }) => view.new_bank ?? "",
    write: (context, value) => setView(context, { new_bank: value === "" ? null : Number(value) }),
  },
  export_rate: field("export_rate"),
  export_loops: field("export_loops"),
  export_fade: field("export_fade"),
} as const satisfies Record<string, Field>;

export type FieldName = keyof typeof FIELDS;

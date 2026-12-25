import manual from "../../crates/control/schema/music-v2.json" with { type: "json" };
import { escape } from "../shared/escape.ts";
import { formatsOf } from "./docs/commands.ts";
import { icon } from "./icons.ts";
import type { NamedAction, Text } from "./locales/text.ts";
import { fill, keysText } from "./locales/text.ts";
import { exportControls } from "./export-controls.ts";
import { QUALITIES } from "./src/actions.ts";
import { KEYS, STEPS_PER_BEAT, VOICES } from "./src/engine/contract.ts";
import { SETTING_NAMES } from "./src/engine/settings.ts";
import type { ExportFormat } from "./src/exports.ts";
import type { FieldName } from "./src/fields.ts";
import { keysOf } from "./src/shortcuts.ts";
import type { Menu } from "./src/view/view.ts";

export const NAME = "PlayDQMJ1 Music";
const BEATS = [2, 3, 4, 5, 6, 7];

const dashed = (name: string): string => name.replaceAll("_", "-");
const labelOf = (text: Text, action: NamedAction): string => escape(text.actions[action]);
const RULE = '<span class="rule"></span>';

type Look = { icon?: string; id?: string; look?: string; extra?: string };

const spokenKeys = (keys: string): string => escape(keys.replace("Ctrl", "Control"));

function keysAttribute(text: Text, action: NamedAction): string {
  const keys = keysOf(action);
  return keys === undefined ? "" : ` aria-keyshortcuts="${spokenKeys(keys)}" data-keys="${escape(keysText(text, keys))}"`;
}

function button(text: Text, action: NamedAction, { icon: drawing = "", id = dashed(action), look = "tool", extra = "" }: Look = {}): string {
  const named = `<span class="name">${labelOf(text, action)}</span>`;
  return `<button type="button"${id && ` id="${id}"`} class="${look}" data-action="${action}"${keysAttribute(text, action)}${extra}>${drawing}${named}</button>`;
}

const iconButton = (text: Text, action: NamedAction, name: string, extra = ""): string => button(text, action, { icon: icon(name), look: "tool bare", extra });

type Role = "menuitem" | "menuitemcheckbox";

function item(text: Text, action: NamedAction, drawing = "", role: Role = "menuitem"): string {
  const keys = keysOf(action);
  const hint = keys === undefined ? "" : `<kbd aria-hidden="true">${escape(keysText(text, keys))}</kbd>`;
  const mark = drawing === "" ? '<span class="mark"></span>' : icon(drawing);
  const spoken = keys === undefined ? "" : ` aria-keyshortcuts="${spokenKeys(keys)}"`;
  return `<button type="button" id="${dashed(action)}" role="${role}" tabindex="-1" data-action="${action}"${spoken}>${mark}<span class="name">${labelOf(text, action)}</span>${hint}</button>`;
}

type Choice = readonly [id: string, target: number, label: string];

function choices(text: Text, action: "quality" | "beats", entries: readonly Choice[]): string {
  const items = entries.map(
    ([id, target, label]) =>
      `<button type="button" id="${action}-${id}" role="menuitemradio" tabindex="-1" data-action="${action}" data-target="${target}"><span class="mark"></span><span class="name">${escape(label)}</span></button>`,
  );
  const label = labelOf(text, action);
  return `<div role="group" class="${action}" aria-label="${label}"><span class="caption" aria-hidden="true">${label}</span>${items.join("")}</div>`;
}

const LINE = "<hr>";
const menuPanel = (name: Menu, label: string, items: readonly string[]): string =>
  `<div id="menu-${name}-panel" class="menu scroller" role="menu" tabindex="-1" aria-label="${label}" popover="manual">\n${items.join("\n")}\n</div>`;
const opening = (name: Menu): string => ` aria-haspopup="menu" aria-expanded="false" aria-controls="menu-${name}-panel"`;

function menu(text: Text, name: Exclude<Menu, "none" | "track">, drawing: string, look: string, items: readonly string[]): string {
  const action = `menu_${name}` as const;
  const caret = look.includes("bare") ? "" : icon("caret-down", "caret");
  const opener = button(text, action, { icon: icon(drawing), look: `${look} opener`, extra: opening(name) }).replace("</button>", `${caret}</button>`);
  return `${opener}${menuPanel(name, labelOf(text, action), items)}`;
}

const toolbar = (label: string, look: string, content: string): string =>
  `<div class="group ${look}" role="toolbar" aria-label="${escape(label)}">\n${content}\n</div>`;

const input = (text: Text, name: FieldName, attributes: string, look = "quiet"): string =>
  `<input id="${dashed(name)}" class="${look}" data-field="${name}" autocomplete="off" aria-label="${escape(text.fields[name])}" ${attributes}>`;
const option = ([value, label]: readonly [string, string]): string => `<option value="${escape(value)}">${escape(label)}</option>`;
const select = (text: Text, name: FieldName, options: readonly (readonly [string, string])[], look = "quiet"): string =>
  `<select id="${dashed(name)}" class="${look}" data-field="${name}" aria-label="${escape(text.fields[name])}">${options.map(option).join("")}</select>`;
const drawn = (text: Text, name: FieldName, drawing: string, control: string): string =>
  `<label class="drawn" for="${dashed(name)}" data-tip="${escape(text.fields[name])}">${icon(drawing)}${control}</label>`;
const labelled = (text: Text, name: FieldName, control: string): string =>
  `<label class="labelled" for="${dashed(name)}"><span>${escape(text.fields[name])}</span>${control}</label>`;

function projectBar(text: Text): string {
  const items = [
    item(text, "new_song", "file-plus"), item(text, "choose_project", "folder-open"), item(text, "save_project", "floppy-disk"), LINE,
    item(text, "show_export", "export"), LINE, item(text, "choose_rom", "game-controller"), item(text, "forget_rom", "trash"),
  ];
  return `${menu(text, "project", "folder-open", "tool", items)}
${RULE}
${input(text, "title", 'type="text" maxlength="64"', "quiet title")}
${iconButton(text, "undo", "arrow-counter-clockwise")}
${iconButton(text, "redo", "arrow-clockwise")}`;
}

function playerBar(text: Text): string {
  const play = button(text, "play", { icon: `${icon("play-fill", "off")}${icon("pause-fill", "on")}`, look: "tool bare play" });
  return `${iconButton(text, "to_start", "skip-back-fill")}
${play}
${iconButton(text, "stop", "stop-fill")}
${iconButton(text, "loop", "repeat")}
<output id="time" aria-live="off" aria-label="${escape(text.fields.time)}">0:00.0</output>
${RULE}
${drawn(text, "tempo", "metronome", input(text, "tempo", 'type="number" min="1" max="999" step="1"'))}`;
}

function soundBar(text: Text): string {
  const voices = Array.from({ length: VOICES }, (_, channel) => `<li id="voice-${channel}"></li>`).join("");
  const quality = QUALITIES.map((name, index) => [name, index, text.options.quality[name]] as const);
  const items = [item(text, "louder", "speaker-high"), item(text, "quieter"), LINE, choices(text, "quality", quality)];
  return `<ol id="voices" class="voices" aria-hidden="true">${voices}</ol>
<output id="voices-count" aria-live="off" aria-label="${escape(text.regions.voices)}">${escape(fill(text.voices, { count: 0, limit: VOICES }))}</output>
${menu(text, "sound", "speaker-high", "tool bare", items)}
${input(text, "volume", 'type="range" min="0" max="100" step="5"', "slider")}
${iconButton(text, "show_help", "question")}`;
}

const keptAnswers = (text: Text): string =>
  [
    button(text, "open_kept", { look: "tool main", extra: " hidden" }), button(text, "save_kept", { extra: " hidden" }), button(text, "delete_kept", { extra: " hidden" }),
    button(text, "save_project", { id: "kept-save-project", look: "tool main", extra: " hidden" }), button(text, "close_kept", { extra: " hidden" }),
  ].join("");

function songs(text: Text): string {
  const tab = `<span class="tab-label">${icon("caret-down", "caret")}${icon("music-notes")}<span class="name">${labelOf(text, "show_songs")}</span></span>`;
  return `<button type="button" id="show-songs" class="songs-tab" data-action="show_songs" aria-expanded="true" aria-controls="songs">${tab}</button>
<section class="songs" id="songs" aria-labelledby="songs-title">
<h2 id="songs-title" tabindex="-1">${escape(text.regions.songs)}</h2>
<div class="filters" id="song-filters">
${select(text, "songs_kind", Object.entries(text.options.kind), "boxed")}
${input(text, "songs_search", `type="search" maxlength="64" placeholder="${escape(text.fields.songs_search)}"`, "boxed")}
</div>
<div id="song-invite" class="invite"><p>${escape(text.rom.invite)}</p>${button(text, "choose_rom", { icon: icon("game-controller"), id: "invite-choose-rom", look: "tool main" })}</div>
<ul id="song-list" class="song-list scroller"></ul>
<p id="song-none" hidden>${escape(text.song.none)}</p>
</section>`;
}

function tracks(text: Text): string {
  return `<section class="tracks scroller" id="tracks" aria-labelledby="tracks-title">
<h2 id="tracks-title" class="unseen">${escape(text.regions.tracks)}</h2>
<div><ol id="track-list" class="track-list"></ol>${button(text, "add_track", { icon: icon("plus") })}</div>
<div class="overview"><canvas id="overview" role="img" aria-label="${escape(text.canvas.overview)}"></canvas><div id="overview-head" class="playhead"></div></div>
</section>
<div id="split" class="split" role="separator" tabindex="0" aria-orientation="horizontal" aria-controls="tracks" aria-label="${escape(text.regions.split)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></div>`;
}

function noteTools(text: Text): string {
  const steps = Object.entries(text.options.grid).sort(([a], [b]) => Number(b) - Number(a));
  return `${iconButton(text, "tool_select", "cursor")}
${iconButton(text, "tool_draw", "pencil-simple")}
${iconButton(text, "tool_erase", "eraser")}
${RULE}
${drawn(text, "grid", "grid-four", select(text, "grid", steps))}
${drawn(text, "velocity", "gauge", input(text, "velocity", 'type="number" min="1" max="127" step="1"'))}`;
}

function viewTools(text: Text): string {
  const beats = BEATS.map((count) => [String(count), count, String(count)] as const);
  const keyboard = [item(text, "write", "", "menuitemcheckbox"), LINE, item(text, "octave_up"), item(text, "octave_down")];
  const more = [
    item(text, "cut", "scissors"), item(text, "copy", "copy"), item(text, "paste", "clipboard"), item(text, "delete", "trash"), item(text, "select_all", "selection"), LINE,
    item(text, "play_here", "play-fill"), LINE, item(text, "fit"), item(text, "taller"), item(text, "shorter"), item(text, "follow", "", "menuitemcheckbox"), LINE, choices(text, "beats", beats),
  ];
  return `${menu(text, "keyboard", "piano-keys", "tool bare", keyboard)}
${iconButton(text, "show_settings", "sliders-horizontal", ' aria-controls="setting-bar"')}
${RULE}
${iconButton(text, "zoom_out", "magnifying-glass-minus")}
${iconButton(text, "zoom_in", "magnifying-glass-plus")}
${menu(text, "more", "dots-three", "tool bare", more)}`;
}

function settingTools(text: Text): string {
  const settings = SETTING_NAMES.map((name) => [name, text.settings[name]] as const);
  return `${select(text, "setting", settings, "boxed")}
${input(text, "setting_value", 'type="number" step="1"', "boxed")}
${button(text, "set_setting")}
${button(text, "remove_setting")}`;
}

function editor(text: Text): string {
  const canvas = (name: keyof Text["canvas"], id: string = name, role = "img", extra = ""): string =>
    `<canvas id="${id}" role="${role}" aria-label="${escape(text.canvas[name])}"${extra}></canvas>`;
  const steer = (name: "left" | "top", most: number, step: number): string =>
    `<input id="${name}" data-field="${name}" class="steer" type="range" min="0" max="${most}" step="${step}" aria-label="${escape(text.fields[name])}" aria-controls="note-grid">`;
  return `<section class="editor" id="editor" aria-labelledby="editor-title">
<div class="grid-bar">
${toolbar(text.regions.tools, "left", noteTools(text))}
<h2 id="editor-title"><span class="unseen">${escape(text.regions.editor)} </span><span id="editor-track"></span></h2>
${toolbar(text.regions.display, "right", viewTools(text))}
</div>
<div class="roll" id="roll">
${steer("left", STEPS_PER_BEAT, STEPS_PER_BEAT)}
${canvas("ruler")}
${steer("top", KEYS, 1)}
${canvas("keys")}
<div class="grid">${canvas("grid", "note-grid", "application", ' tabindex="0" aria-describedby="cursor"')}<div id="grid-head" class="playhead"></div></div>
<span class="lane-name">${escape(text.fields.velocity)}</span>
${canvas("velocity", "velocity-lane")}
<div id="setting-bar" class="setting-bar">${toolbar(text.regions.setting, "left", settingTools(text))}</div>
${canvas("setting", "setting-lane")}
</div>
</section>`;
}

function dialog(id: string, title: string, body: string, actions: string): string {
  return `<dialog id="${id}-dialog" aria-labelledby="${id}-title">
<h2 id="${id}-title" tabindex="-1" autofocus>${escape(title)}</h2>
<div class="body scroller" role="group" aria-labelledby="${id}-title">
${body}
</div>
<p id="${id}-notice" class="dialog-notice" role="alert"></p>
<div class="answers">${actions}</div>
</dialog>`;
}

const closing = (text: Text, id: string): string => button(text, "close", { id: `close-${id}` });
const main = (text: Text, action: NamedAction, drawing = ""): string => button(text, action, { icon: drawing && icon(drawing), look: "tool main" });

function helpTable(caption: string, rows: readonly (readonly [string, string])[]): string {
  const body = rows.map(([keys, meaning]) => `<tr><th scope="row">${keys}</th><td>${escape(meaning)}</td></tr>`).join("\n");
  return `<table>\n<caption>${escape(caption)}</caption>\n<tbody>\n${body}\n</tbody>\n</table>`;
}

const exportWarning = (text: Text): string => `<div id="export-warning" class="warning" role="status" hidden></div>
<p data-family="console" hidden>${escape(text.export.console)}</p>`;

const exportFoot = (text: Text): string => `<div class="foot">
<p id="export-estimate" aria-live="polite"></p>
<p><output id="export-state"></output> <output id="export-percent" aria-live="off"></output></p>
<progress id="export-progress" max="1" value="0" aria-label="${escape(text.fields.progress)}" hidden></progress>
</div>
${button(text, "export", { icon: icon("export"), look: "tool main", extra: ' aria-describedby="export-estimate export-warning"' })}${closing(text, "export")}`;

function dialogs(text: Text, shortcuts: readonly (readonly [string, string])[], formats: readonly ExportFormat[]): string {
  const gestures = text.help.gestures.map(({ keys, text: meaning }) => [escape(keys), meaning] as const);
  const help = `<p>${escape(text.help.kept)}</p>
${helpTable(text.help.keyboard, shortcuts)}
<p>${escape(text.help.positions)}</p>
${helpTable(text.help.mouse, gestures)}
<p>${escape(fill(text.exported, { formats: formats.map(({ name }) => name).join(text.comma) }))}</p>
<p>${escape(text.coming)}</p>
<p><a href="/icons/LICENSE.txt">${escape(text.icons)}</a></p>
<p><a href="/licenses/">${escape(text.licenses)}</a></p>
<p><a href="/licenses/#lame">${escape(text.lame)}</a></p>`;
  const banks = labelled(text, "new_bank", select(text, "new_bank", [["", text.create.console]], "boxed"));
  return [
    dialog("new", text.create.title, `${banks}\n<p>${escape(text.create.text)}</p>`, `${main(text, "create_song")}${closing(text, "new")}`),
    dialog("export", text.export.title, `${exportControls(text, formats)}\n${exportWarning(text)}\n<p>${escape(text.export.rights)}</p>`, exportFoot(text)),
    dialog("replace", text.replace.title, '<p id="replace-text"></p>', `${main(text, "keep")}${button(text, "replace")}`),
    dialog("delete", text.remove.title, '<p id="delete-text"></p>', `${button(text, "keep", { id: "keep-song", look: "tool main" })}${button(text, "confirm_delete")}`),
    dialog("help", text.help.title, help, closing(text, "help")),
  ].join("\n");
}

function templates(text: Text): string {
  const row = (action: NamedAction, drawing: string, look = "tool bare", extra = ""): string => button(text, action, { icon: drawing, id: "", look, extra });
  const items = [
    item(text, "rename_track", "pencil-simple"), LINE, item(text, "loop_here", "repeat"), item(text, "loop_off"), item(text, "end_here"), LINE,
    item(text, "remove_track", "trash"),
  ];
  return `${menuPanel("track", labelOf(text, "menu_track"), items)}
<template id="song-row"><li><button type="button" class="song" data-action="open_song"><span class="name"></span><span class="details"></span></button></li></template>
<template id="track-row"><li class="track">
<button type="button" class="track-name" data-action="select_track"><span class="name"></span></button>
<input type="text" class="boxed" data-field="track_name" maxlength="64" autocomplete="off" aria-label="${escape(text.fields.track_name)}" hidden>
<span class="instrument"><span class="main-text"></span><small></small><select data-field="instrument" aria-label="${escape(text.fields.instrument)}"></select></span>
${row("mute", `${icon("speaker-high", "off")}${icon("speaker-x", "on")}`)}
${row("solo", icon("headphones"))}
${row("menu_track", icon("dots-three-vertical"), "tool bare opener", opening("track"))}
</li></template>`;
}

export function musicContent(text: Text, shortcuts: readonly (readonly [string, string])[], formats = formatsOf(manual)): string {
  return `<div id="studio" class="studio">
<h1 class="unseen">${NAME}</h1>
<div class="bar">
${toolbar(text.regions.project, "left", projectBar(text))}
${toolbar(text.regions.player, "center", playerBar(text))}
${toolbar(text.regions.sound, "right", soundBar(text))}
</div>
<div class="notices">
<div class="notice" id="notice"><p id="notice-text" role="status"></p>${button(text, "close_notice", { extra: " hidden" })}</div>
<div class="notice" id="kept"><p id="kept-text" role="status"></p>${keptAnswers(text)}</div>
</div>
${songs(text)}
${tracks(text)}
${editor(text)}
<section class="budget" aria-label="${escape(text.regions.budget)}">
<output id="budget-voices"></output><output id="budget-halted" class="alert"></output><output id="budget-lost"></output><output id="budget-size"></output><output id="budget-truncated"></output>
<output id="cursor"></output><output id="rom">${escape(text.rom.none)}</output>
</section>
<div id="tip" class="tip" role="tooltip" popover="manual"><span></span><kbd></kbd></div>
${dialogs(text, shortcuts, formats)}
${templates(text)}
<input id="rom-input" type="file" accept=".nds" hidden>
<input id="project-input" type="file" accept=".json,application/json" hidden>
<noscript><p>${escape(text.script)}</p></noscript>
</div>`;
}

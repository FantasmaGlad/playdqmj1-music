import type { Text } from "../../locales/text.ts";
import { fill, trackTitle } from "../../locales/text.ts";
import type { GameSong, Instrument, RomStatus, Song, Track } from "../engine/contract.ts";
import { KEYS } from "../engine/contract.ts";
import type { Model } from "../view/model.ts";
import { keyName } from "../view/time.ts";
import { targetOf } from "./controls.ts";
import { copyRow, find, optionOf, part, setText } from "./dom.ts";

const PROGRAMS = 128;

const programName = (text: Text, program: number): string => fill(text.instrument.name, { number: program });

function instrumentDetails(text: Text, { kind, low_key, high_key }: Instrument): string {
  const nature = text.options.instrument[kind];
  if (low_key === 0 && high_key === KEYS - 1) return nature;
  return `${nature}${text.comma}${fill(text.instrument.range, { low: keyName(low_key, text.notes), high: keyName(high_key, text.notes) })}`;
}

function instrumentOptions(text: Text, instruments: readonly Instrument[]): HTMLOptionElement[] {
  if (instruments.length === 0) return Array.from({ length: PROGRAMS }, (_, program) => optionOf(String(program), programName(text, program)));
  return instruments.map((each) => optionOf(String(each.program), `${programName(text, each.program)} (${instrumentDetails(text, each)})`));
}

export class TrackList {
  private readonly model: Model;
  private readonly text: Text;
  private readonly list: HTMLElement;
  private readonly template: HTMLTemplateElement;
  private readonly add: HTMLElement;
  private shown = "";
  private rom: RomStatus | null = null;

  constructor(root: HTMLElement, model: Model, text: Text, rename: (track: number | null) => void) {
    this.model = model;
    this.text = text;
    this.list = find(root, "track-list", HTMLOListElement);
    this.add = find(root, "add-track", HTMLElement);
    this.list.addEventListener("dblclick", ({ target }) => {
      const name = target instanceof Element ? target.closest(".track-name") : null;
      if (name) rename(targetOf(name));
    });
    this.list.addEventListener("focusout", ({ target }) => {
      if (target instanceof HTMLInputElement && !target.hidden) rename(null);
    });
    this.list.addEventListener("keydown", (event) => {
      const { key, target, isComposing } = event;
      if (isComposing || !(target instanceof HTMLInputElement)) return;
      if (key === "Escape") target.value = target.defaultValue;
      if (["Escape", "Enter"].includes(key) && target.value === target.defaultValue) rename(null);
    });
    this.template = find(root, "track-row", HTMLTemplateElement);
  }

  refresh(): void {
    const { rom, song, track: current } = this.model;
    if (!song) return;
    const wanted = JSON.stringify([song.bank, song.tracks.map(({ id }) => id)]);
    if (wanted !== this.shown || rom !== this.rom) this.rebuild(song);
    this.shown = wanted;
    this.rom = rom;
    song.tracks.forEach((track, index) => {
      const row = this.list.children[index];
      if (!row) return;
      this.showTrack(row, track, track.id === current?.id, song);
    });
  }

  private showTrack(row: Element, track: Track, chosen: boolean, song: Song): void {
    const { text, model } = this;
    const title = trackTitle(text, track.name);
    const program = String(track.program);
    const select = part<HTMLSelectElement>(row, "select");
    if (![...select.options].some(({ value }) => value === program)) select.append(optionOf(program, programName(text, track.program)));
    const instrument = model.instrumentsOf(song).find((each) => each.program === track.program);
    setText(part(row, ".main-text"), programName(text, track.program));
    setText(part(row, "small"), instrument ? instrumentDetails(text, instrument) : "");
    setText(part(row, ".track-name .name"), title);
    row.classList.toggle("chosen", chosen);
    row.setAttribute("aria-label", title);
    const input = part<HTMLInputElement>(row, "input");
    const renaming = model.view.renaming === track.id;
    if (input.hidden !== renaming) return;
    const name = part<HTMLElement>(row, ".track-name");
    const isHeld = document.activeElement === input;
    input.value = title;
    input.defaultValue = title;
    name.hidden = renaming;
    if (!renaming && isHeld) name.focus();
    input.hidden = !renaming;
    if (!renaming) return;
    input.focus();
    input.select();
  }

  private rebuild(song: Song): void {
    const held = this.list.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const before = [...this.list.children].findIndex((row) => row.contains(held));
    const [target, kind] = [held && targetOf(held), held?.dataset["action"]];
    this.build(song);
    if (!held) return;
    const at = song.tracks.findIndex(({ id }) => id === target);
    const row = this.list.children[at < 0 ? Math.min(before, song.tracks.length - 1) : at];
    (row?.querySelector<HTMLElement>(`[data-action="${kind ?? "select_track"}"]`) ?? this.add).focus();
  }

  private build(song: Song): void {
    const options = instrumentOptions(this.text, this.model.instrumentsOf(song));
    const rows = song.tracks.map(({ id }, index) => {
      const row = copyRow(this.template, id);
      row.style.setProperty("--track", `var(--track-${index + 1})`);
      for (const control of row.querySelectorAll<HTMLElement>("button, input, select")) {
        control.id = `track-${id}-${(control.dataset["action"] ?? control.dataset["field"] ?? "").replaceAll("_", "-")}`;
      }
      part<HTMLSelectElement>(row, "select").replaceChildren(...options.map((option) => option.cloneNode(true)));
      return row;
    });
    this.list.replaceChildren(...rows);
  }
}

const matches = ({ name, id, kind }: GameSong, wantedKind: string, search: string): boolean =>
  (wantedKind === "all" || kind === wantedKind) && `${id} ${name}`.toLowerCase().includes(search.trim().toLowerCase());

export class SongList {
  private readonly model: Model;
  private readonly text: Text;
  private readonly panel: HTMLElement;
  private readonly list: HTMLElement;
  private readonly none: HTMLElement;
  private readonly invite: HTMLElement;
  private readonly filters: HTMLElement;
  private readonly banks: HTMLSelectElement;
  private readonly template: HTMLTemplateElement;
  private shown = "";
  private songs: readonly GameSong[] | null = null;

  constructor(root: HTMLElement, model: Model, text: Text) {
    this.model = model;
    this.text = text;
    this.panel = find(root, "songs", HTMLElement);
    this.list = find(root, "song-list", HTMLUListElement);
    this.none = find(root, "song-none", HTMLElement);
    this.filters = find(root, "song-filters", HTMLElement);
    this.invite = find(root, "song-invite", HTMLElement);
    this.banks = find(root, "new-bank", HTMLSelectElement);
    this.template = find(root, "song-row", HTMLTemplateElement);
  }

  refresh(): void {
    const { view, songs } = this.model;
    this.panel.hidden = !view.songs;
    this.invite.hidden = songs.length > 0;
    this.filters.hidden = songs.length === 0;
    this.list.hidden = songs.length === 0;
    const wanted = JSON.stringify([view.songs_kind, view.songs_search]);
    if (wanted === this.shown && songs === this.songs) return;
    this.shown = wanted;
    this.songs = songs;
    const found = songs.filter((song) => song.notes > 0 && matches(song, view.songs_kind, view.songs_search));
    this.list.replaceChildren(...found.map((song) => this.row(song)));
    this.none.hidden = found.length > 0 || songs.length === 0;
  }

  refreshBanks(): void {
    const names = new Map<number, string[]>();
    for (const { bank, name, kind } of this.model.songs) if (kind === "music") names.set(bank, [...(names.get(bank) ?? []), name]);
    const options = [...names].map(([bank, songs]) => optionOf(String(bank), fill(this.text.create.bank, { names: songs.slice(0, 3).join(", ") })));
    this.banks.replaceChildren(optionOf("", this.text.create.console), ...options);
  }

  private row(song: GameSong): HTMLElement {
    const row = copyRow(this.template, song.id);
    part(row, "button").id = `open-song-${song.id}`;
    setText(part(row, ".name"), song.name);
    const details = fill(this.text.song.details, { tracks: song.tracks, notes: song.notes });
    setText(part(row, ".details"), song.loops ? `${details}${this.text.comma}${this.text.song.loops}` : details);
    return row;
  }
}
